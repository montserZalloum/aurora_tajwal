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
  type ApprovalChainRef,
  type ApprovalChainTreeQuery,
  type ApprovalChainTreeResponse,
  type ChainCoverageQuery,
  type ChainCoverageResponse,
  type ChainCoverageRow,
  type CreateApprovalChainInput,
  type EndApprovalChainInput,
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

/** The refusal `remove` (archive) gives for a chain an approval, a delegation or a view receipt names
 *  (PD-720 §3). */
function chainInUseError(): DomainError {
  return validationFailed([fieldError('chain_id', 'chain_in_use', 'a chain that an approval has used cannot be archived; end it instead', 'السلسلة استُخدمت في اعتماد سابق؛ يمكن إنهاؤها فقط')])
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

const STATION_CONTROL_FIELDS = ['role_id', 'station_kind', 'required', 'allows_dual', 'rotating', 'turnaround_sla_hours', 'escalates_to_role_id'] as const

/** Match explicit predecessor ids first; older clients can match unchanged kind/role occurrences.
 * Unmatched occurrences are additions/removals rather than a guessed identity change. */
function stationDiff(before: ApprovalStationRow[], after: ApprovalStationRow[], drafts: UpdateApprovalChainInput['stations']) {
  const available = new Map(before.map((station) => [station.id, station]))
  const explicitSources = new Set(drafts.flatMap((station) => station.source_station_id ? [station.source_station_id] : []))
  const pairs: Array<{ before: ApprovalStationRow; after: ApprovalStationRow }> = []
  const added: ApprovalStationRow[] = []
  for (const station of after) {
    const draft = drafts.find((candidate) => candidate.sequence === station.sequence)
    const previous = draft?.source_station_id
      ? available.get(draft.source_station_id)
      : [...available.values()].find((candidate) => !explicitSources.has(candidate.id) && candidate.role_id === station.role_id && candidate.station_kind === station.station_kind)
    if (!previous) {
      added.push(station)
      continue
    }
    available.delete(previous.id)
    pairs.push({ before: previous, after: station })
  }
  const previousOrder = [...pairs].sort((a, b) => a.before.sequence - b.before.sequence)
  return {
    added,
    removed: [...available.values()],
    // Relative order avoids labelling the shifts caused solely by insertion/deletion as reorders.
    reordered: pairs.filter((pair, index) => previousOrder[index]?.before.id !== pair.before.id).map((pair) => ({ before: pair.before, after: pair.after })),
    changed: pairs.flatMap((pair) => {
      const fields = STATION_CONTROL_FIELDS.filter((field) => pair.before[field] !== pair.after[field])
      return fields.length > 0 ? [{ ...pair, fields }] : []
    }),
  }
}

async function auditChainVersion(by: WriteContext, before: Record<string, unknown> | null, after: ApprovalChainWithStations, diff: ReturnType<typeof stationDiff>, reason: string) {
  await createAuditWriter().write({
    actorId: by.actorId,
    legalEntityId: after.legal_entity_id,
    actorRole: by.actorRole,
    realm: by.realm,
    entityType: 'approval_chain',
    entityId: after.id,
    action: 'create',
    before,
    after: { ...after, predecessor_chain_id: before?.['id'] ?? null, station_diff: diff },
    reason,
    reasonCodeId: null,
    ip: by.ip ?? null,
    station: by.station ?? null,
    requestId: by.requestId,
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

/** A live chain by id. An archived chain answers as not found (PD-720 §3). Callers that read a
 *  chain an instance pinned never reach here with an archived one: archiving refuses a referenced chain. */
async function loadChainDbRow(runner: Queryable, id: string): Promise<ChainDbRow | undefined> {
  const { rows } = await runner.query(
    `SELECT ${CHAIN_COLUMNS} FROM approval_chain WHERE id = $1 AND archived_at IS NULL`,
    [id],
  )
  return (rows as ChainDbRow[])[0]
}

/** The scope a chain names, with its client and site (PD-720 §5). A client chain has no site. */
const CHAIN_SCOPE_SELECT = `CASE ch.scope_kind WHEN 'client' THEN cl.name_ar WHEN 'site' THEN st.name_ar ELSE dep.name_ar END AS scope_name_ar,
       cl.id AS client_id, cl.name_ar AS client_name_ar,
       CASE WHEN ch.scope_kind = 'client' THEN NULL ELSE st.id END AS site_id,
       CASE WHEN ch.scope_kind = 'client' THEN NULL ELSE st.name_ar END AS site_name_ar`

const CHAIN_SCOPE_JOINS = `LEFT JOIN department dep
         ON ch.scope_kind = 'department' AND dep.id = ch.scope_ref AND dep.legal_entity_id = ch.legal_entity_id
       LEFT JOIN site st
         ON st.legal_entity_id = ch.legal_entity_id
        AND st.id = CASE ch.scope_kind WHEN 'site' THEN ch.scope_ref WHEN 'department' THEN dep.site_id END
       LEFT JOIN client cl
         ON cl.legal_entity_id = ch.legal_entity_id
        AND cl.id = CASE ch.scope_kind WHEN 'client' THEN ch.scope_ref ELSE st.client_id END`

/** Departments that count as open and live (PD-720 §5): open on the day, site and client not
 *  archived. Coverage, the tree and every chain's governed count read from this population. */
const ACTIVE_DEPARTMENT_JOINS = `JOIN site s
         ON s.id = d.site_id AND s.legal_entity_id = d.legal_entity_id AND s.archived_at IS NULL
       JOIN client c
         ON c.id = s.client_id AND c.legal_entity_id = d.legal_entity_id AND c.archived_at IS NULL`

type ChainScopeDbRow = {
  chain_id: string
  scope_name_ar: string | null
  client_id: string | null
  client_name_ar: string | null
  site_id: string | null
  site_name_ar: string | null
}

type ChainRefDbRow = {
  id: string
  name_ar: string
  scope_kind: ApprovalChainRef['scope_kind']
  scope_ref: string
  valid_from: string
  valid_to: string | null
  station_count: number
}

function chainRefOf(row: ChainRefDbRow | undefined): ApprovalChainRef | null {
  if (!row) return null
  return {
    id: row.id,
    name_ar: row.name_ar,
    scope_kind: row.scope_kind,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
    station_count: row.station_count,
  }
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Each chain's verdict is computed once per call, however many rows name it (PD-720 §5). */
function memoizedChainValidity(runner: Queryable): (chainId: string) => Promise<boolean> {
  const verdicts = new Map<string, Promise<boolean>>()
  return (chainId) => {
    let verdict = verdicts.get(chainId)
    if (!verdict) {
      verdict = isAttendanceChainValid(runner, chainId)
      verdicts.set(chainId, verdict)
    }
    return verdict
  }
}

async function loadChainScopes(runner: Queryable, legalEntityId: string, chainIds: readonly string[]): Promise<Map<string, ChainScopeDbRow>> {
  const { rows } = await runner.query<ChainScopeDbRow>(
    `SELECT ch.id AS chain_id, ${CHAIN_SCOPE_SELECT}
       FROM approval_chain ch
       ${CHAIN_SCOPE_JOINS}
      WHERE ch.id = ANY($1::text[]) AND ch.legal_entity_id = $2`,
    [chainIds, legalEntityId],
  )
  return new Map(rows.map((row) => [row.chain_id, row]))
}

/** The departments each chain governs on `asOf` (PD-720 §5): active departments under the chain's
 *  scope whose effective chain that day is this chain. One query for any number of chains. */
async function loadGovernedDepartments(
  runner: Queryable,
  legalEntityId: string,
  chainIds: readonly string[],
  asOf: string,
): Promise<Map<string, string[]>> {
  const governed = new Map(chainIds.map((chainId) => [chainId, [] as string[]]))
  if (chainIds.length === 0) return governed
  const { rows } = await runner.query<{ chain_id: string; department_id: string }>(
    `SELECT ch.id AS chain_id, d.id AS department_id
       FROM approval_chain ch
       JOIN department d ON d.legal_entity_id = ch.legal_entity_id
       ${ACTIVE_DEPARTMENT_JOINS}
      WHERE ch.id = ANY($1::text[]) AND ch.legal_entity_id = $2
        AND ((ch.scope_kind = 'department' AND d.id = ch.scope_ref)
          OR (ch.scope_kind = 'site' AND s.id = ch.scope_ref)
          OR (ch.scope_kind = 'client' AND c.id = ch.scope_ref))
        AND d.opened_on <= $3::date AND (d.closed_on IS NULL OR $3::date < d.closed_on)
        AND attendance_effective_chain_id(ch.legal_entity_id, d.id, $3::date) = ch.id
      ORDER BY ch.id, d.name_ar, d.id`,
    [chainIds, legalEntityId, asOf],
  )
  for (const row of rows) governed.get(row.chain_id)?.push(row.department_id)
  return governed
}

/**
 * The read model of each chain: its scope, its stations, the departments it governs on `asOf`
 * and the warnings and unstaffed stations over those departments (PD-720 §5). The stations, the
 * scopes and the governed departments are read once for every chain shown; the warning and the
 * unstaffed check still run per chain, and only for a chain that has the stations they need.
 */
async function chainReadModels(runner: Queryable, chains: readonly ChainDbRow[], asOf: string): Promise<ApprovalChainWithStations[]> {
  if (chains.length === 0) return []
  const chainIds = chains.map((chain) => chain.id)
  const legalEntityId = chains[0]!.legal_entity_id
  const { rows: stationRows } = await runner.query(
    `SELECT ${STATION_COLUMNS} FROM approval_station WHERE chain_id = ANY($1::text[]) ORDER BY chain_id, sequence`,
    [chainIds],
  )
  const stationsByChain = new Map<string, ApprovalStationRow[]>(chainIds.map((chainId) => [chainId, []]))
  for (const row of stationRows as StationDbRow[]) stationsByChain.get(row.chain_id)?.push(mapStationRow(row))
  const scopes = await loadChainScopes(runner, legalEntityId, chainIds)
  const governed = await loadGovernedDepartments(runner, legalEntityId, chainIds, asOf)

  const models: ApprovalChainWithStations[] = []
  for (const chain of chains) {
    const scope = scopes.get(chain.id)
    if (!scope?.scope_name_ar || !scope.client_id || !scope.client_name_ar) {
      throw new Error(`approval_chain ${chain.id} names a scope that does not resolve`)
    }
    const stations = stationsByChain.get(chain.id) ?? []
    const departmentIds = governed.get(chain.id) ?? []
    const warnings: Array<'single_person_chain'> = await singlePersonWarning(
      runner,
      chain.legal_entity_id,
      departmentIds,
      stations.filter((station) => station.required).map((station) => station.role_id),
      asOf,
    ) ? ['single_person_chain'] : []
    const unstaffed = await unstaffedClientRepStationIds(
      runner,
      stations.map((station) => ({ stationId: station.id, role_id: station.role_id, station_kind: station.station_kind })),
      { kind: 'departments', value: { clientId: scope.client_id, legalEntityId: chain.legal_entity_id, departmentIds } },
    )
    models.push({
      ...mapChainRow(chain),
      scope_name_ar: scope.scope_name_ar,
      client_id: scope.client_id,
      client_name_ar: scope.client_name_ar,
      site_id: scope.site_id,
      site_name_ar: scope.site_name_ar,
      governed_department_count: departmentIds.length,
      stations,
      warnings,
      unstaffed_client_station_ids: unstaffed,
    })
  }
  return models
}

async function loadChainWithStations(runner: Queryable, id: string): Promise<ApprovalChainWithStations> {
  const chain = await loadChainDbRow(runner, id)
  if (!chain) throw new Error(`approval_chain ${id} does not exist`)
  const [model] = await chainReadModels(runner, [chain], today())
  return model!
}

/**
 * The reference a daily-sheet read names its chain by (PD-720 §5): the chain's name and the
 * scope it is set on. Undefined when the chain is not in the entity. The chain is always one an
 * instance pinned, which archiving never touches, so an archived row needs no filter here.
 */
export async function loadChainRef(
  runner: Queryable,
  legalEntityId: string,
  chainId: string,
): Promise<{ id: string; name_ar: string; scope_kind: ApprovalChainRow['scope_kind']; scope_name_ar: string } | undefined> {
  const { rows } = await runner.query<{ id: string; name_ar: string; scope_kind: ApprovalChainRow['scope_kind']; scope_name_ar: string | null }>(
    `SELECT ch.id, ch.name_ar, ch.scope_kind, ${CHAIN_SCOPE_SELECT}
       FROM approval_chain ch
       ${CHAIN_SCOPE_JOINS}
      WHERE ch.id = $1 AND ch.legal_entity_id = $2`,
    [chainId, legalEntityId],
  )
  const row = rows[0]
  if (!row?.scope_name_ar) return undefined
  return { id: row.id, name_ar: row.name_ar, scope_kind: row.scope_kind, scope_name_ar: row.scope_name_ar }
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
        AND archived_at IS NULL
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
    messageEn: 'the scope already has an approval chain for part of this validity period',
    details: {
      fields: [fieldError(
        'valid_from',
        'overlap',
        'the requested validity period overlaps an existing chain for this scope',
        'تتداخل فترة السريان مع سلسلة اعتماد قائمة لنفس النطاق',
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
 * PD-654 (F-6/D-4): one staff person who holds every required station's role on one of these
 * departments. Advisory: it never blocks a save, and the warning only asks whether one person
 * could cover the whole path (PD-720 §5 counts only the departments a chain governs).
 */
async function singlePersonWarning(
  runner: Queryable,
  legalEntityId: string,
  departmentIds: readonly string[],
  requiredRoleIds: readonly string[],
  asOf: string,
): Promise<boolean> {
  if (departmentIds.length === 0 || requiredRoleIds.length < 2) return false
  const { rows } = await runner.query<{ warning: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM department d
         JOIN site s ON s.id = d.site_id
         JOIN user_account ua ON ua.legal_entity_id = d.legal_entity_id
        WHERE d.legal_entity_id = $1 AND d.id = ANY($2::text[])
          AND ua.realm = 'staff' AND ua.status = 'active' AND ua.is_system = false
          AND NOT EXISTS (
            SELECT 1
              FROM unnest($3::text[]) AS required_role(role_id)
             WHERE NOT EXISTS (
               SELECT 1
                 FROM user_role ur
                 JOIN data_scope ds ON ds.user_account_id = ur.user_account_id
                WHERE ur.user_account_id = ua.id AND ur.role_id = required_role.role_id
                  AND ur.withdrawn_at IS NULL
                  AND ur.valid_from <= $4::date AND (ur.valid_to IS NULL OR $4::date < ur.valid_to)
                  AND ds.withdrawn_at IS NULL
                  AND ds.valid_from <= $4::date AND (ds.valid_to IS NULL OR $4::date < ds.valid_to)
                  AND (
                    (ds.scope_kind = 'department' AND ds.scope_ref = d.id)
                    OR (ds.scope_kind = 'site' AND ds.scope_ref = s.id)
                    OR (ds.scope_kind = 'client' AND ds.scope_ref = s.client_id)
                    OR (ds.scope_kind = 'legal_entity' AND ds.scope_ref = $1)
                  )
             )
          )
     ) AS warning`,
    [legalEntityId, departmentIds, requiredRoleIds, asOf],
  )
  return rows[0]?.warning ?? false
}

/**
 * The active departments a draft at one scope would govern from `asOf` (PD-720 §5): those under the
 * scope whose effective chain that day is missing, at the scope's level, or less specific. Only a
 * department with a MORE specific chain keeps it, so it is the one left out.
 */
async function departmentsDraftWouldGovern(
  runner: Queryable,
  legalEntityId: string,
  scopeKind: string,
  scopeRef: string,
  asOf: string,
): Promise<string[]> {
  const { rows } = await runner.query<{ department_id: string }>(
    `SELECT d.id AS department_id
       FROM department d
       ${ACTIVE_DEPARTMENT_JOINS}
       JOIN LATERAL (SELECT attendance_effective_chain_id(d.legal_entity_id, d.id, $3::date) AS id) effective ON true
       LEFT JOIN approval_chain eff ON eff.id = effective.id
      WHERE d.legal_entity_id = $1
        AND d.opened_on <= $3::date AND (d.closed_on IS NULL OR $3::date < d.closed_on)
        AND (($2::text = 'client' AND c.id = $4) OR ($2::text = 'site' AND s.id = $4) OR ($2::text = 'department' AND d.id = $4))
        AND (eff.id IS NULL
          OR (CASE eff.scope_kind WHEN 'client' THEN 1 WHEN 'site' THEN 2 ELSE 3 END)
             <= (CASE $2::text WHEN 'client' THEN 1 WHEN 'site' THEN 2 ELSE 3 END))
      ORDER BY d.name_ar, d.id`,
    [legalEntityId, scopeKind, asOf, scopeRef],
  )
  return rows.map((row) => row.department_id)
}

const ATTENDANCE_SCOPE_KINDS: readonly string[] = ['client', 'site', 'department']

/** Station rules, the same at every level (PD-720 §1). */
function validityErrors(
  scopeRef: string,
  stations: ReadonlyArray<{
    sequence: number
    role_id: string
    station_kind: StationKind
    required: boolean
  }>,
): FieldError[] {
  const errors: FieldError[] = []
  if (!scopeRef) errors.push(fieldError('scope_ref', 'required', 'scope id is required', 'النطاق مطلوب'))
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

/**
 * The scope a chain names must exist in the caller's legal entity and be live: a client or
 * site not archived, a department not closed on `validFrom` (the chain's first day). The
 * reference is not a foreign key (`scope_ref` is polymorphic), so it is checked here at save
 * and at resolve. PD-720 §4.
 */
async function scopeRefErrors(
  runner: Queryable,
  legalEntityId: string,
  scopeKind: string,
  scopeRef: string,
  validFrom: string | undefined,
): Promise<FieldError[]> {
  if (!ATTENDANCE_SCOPE_KINDS.includes(scopeKind)) {
    return [fieldError('scope_kind', 'unsupported_scope_kind', `scope_kind ${scopeKind} is not an attendance scope`, 'نوع النطاق غير مدعوم')]
  }
  if (!scopeRef) return []
  if (scopeKind === 'client' || scopeKind === 'site') {
    const table = scopeKind
    const { rows } = await runner.query<{ id: string }>(
      `SELECT id FROM ${table} WHERE id = $1 AND legal_entity_id = $2 AND archived_at IS NULL`,
      [scopeRef, legalEntityId],
    )
    if (rows[0]) return []
    return scopeKind === 'client'
      ? [fieldError('scope_ref', 'client_not_found', `client ${scopeRef} does not exist`, 'العميل غير موجود')]
      : [fieldError('scope_ref', 'site_not_found', `site ${scopeRef} does not exist`, 'الموقع غير موجود')]
  }
  const { rows } = await runner.query<{ closed_on: string | null }>(
    'SELECT closed_on::text AS closed_on FROM department WHERE id = $1 AND legal_entity_id = $2',
    [scopeRef, legalEntityId],
  )
  const department = rows[0]
  const closedOnStart = department?.closed_on != null && validFrom !== undefined && validFrom >= department.closed_on
  if (!department || closedOnStart) {
    return [fieldError('scope_ref', 'department_not_found', `department ${scopeRef} does not exist or is closed`, 'القسم غير موجود أو مغلق')]
  }
  return []
}

/**
 * The §6.3 rules for one attendance chain: scope, stations and the preparer's permission.
 * Shared by save (create, fork, station edit) and by resolve, so a chain that was valid when
 * saved is still judged the same way when a sheet reaches it.
 */
export async function validateAttendanceChain(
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
  validFrom?: string,
): Promise<FieldError[]> {
  const errors = validityErrors(scopeRef, stations)
  errors.push(...(await scopeRefErrors(runner, legalEntityId, scopeKind, scopeRef, validFrom)))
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
  return (await validateAttendanceChain(
    runner,
    chain.legal_entity_id,
    chain.scope_kind,
    chain.scope_ref,
    stations,
    chain.valid_from,
  )).length === 0
}

// ------------------------------------------------------------------- service

export function createPgChainService(): ChainService {
  return {
    async preview(input: ApprovalChainPreviewInput, legalEntityId: string): Promise<ApprovalChainPreviewResponse | null> {
      const pool = appPool()
      const asOf = input.valid_from ?? today()
      // A draft on a scope that does not exist, is archived, or is closed by its start is not a draft.
      if ((await scopeRefErrors(pool, legalEntityId, input.scope_kind, input.scope_ref, asOf)).length > 0) return null
      const departmentIds = await departmentsDraftWouldGovern(pool, legalEntityId, input.scope_kind, input.scope_ref, asOf)
      const requiredRoleIds = input.stations.filter((station) => station.required).map((station) => station.role_id)
      const warning = await singlePersonWarning(pool, legalEntityId, departmentIds, requiredRoleIds, today())
      return { warnings: warning ? ['single_person_chain'] : [] }
    },

    async resolve(subject, tx) {
      const runner: Queryable = tx ?? appPool()
      // The level walk (department, site, client) lives in attendance_effective_chain_id
      // (1191, PD-720). An invalid chain is refused here and never falls back. The row lock
      // (FOR SHARE) makes an archive wait for a sign that is pinning this chain; a sign that
      // starts after an archive commits finds no chain (PD-720 §3).
      const { rows } = await runner.query(
        `SELECT ${CHAIN_COLUMNS}
           FROM approval_chain
          WHERE legal_entity_id = $1
            AND id = attendance_effective_chain_id($1, $2, $3::date)
            AND archived_at IS NULL
          FOR SHARE`,
        [subject.legalEntityId, subject.departmentId, subject.entryDate],
      )
      const chainRow = (rows as ChainDbRow[])[0]
      if (!chainRow) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ChainNotResolved,
          status: 409,
          messageAr: 'لا توجد سلسلة اعتماد سارية لهذا القسم بهذا التاريخ',
          messageEn: `no approval chain applies to department ${subject.departmentId} on ${subject.entryDate}`,
          details: { reason: 'missing', department_id: subject.departmentId, entry_date: subject.entryDate },
        })
      }
      const stations = await loadStations(runner, chainRow.id)
      const errors = await validateAttendanceChain(
        runner,
        chainRow.legal_entity_id,
        chainRow.scope_kind,
        chainRow.scope_ref,
        stations,
        chainRow.valid_from,
      )
      if (errors.length > 0) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ChainNotResolved,
          status: 409,
          messageAr: 'سلسلة الاعتماد المطبّقة على هذا القسم غير صالحة بهذا التاريخ',
          messageEn: `effective chain ${chainRow.id} is invalid for department ${subject.departmentId} on ${subject.entryDate}`,
          details: {
            reason: 'invalid',
            department_id: subject.departmentId,
            entry_date: subject.entryDate,
            chain_id: chainRow.id,
            scope_kind: chainRow.scope_kind,
            fields: errors,
          },
        })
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
      // A client's chains at all three levels: the client scope, its sites and its departments (PD-720 §5).
      if (query.client_id !== undefined) {
        values.push(query.client_id)
        filters.push(`client_id = $${values.length}`)
      }
      const pool = appPool()
      // Ordered by level, then the scope's name, then the start date: a list reads top-down.
      const result = await pagedList<ChainDbRow, Record<string, never>>(pool, {
        select: '*',
        from: `(
          SELECT ch.id, ch.legal_entity_id, ch.scope_kind, ch.scope_ref, ch.name_ar,
                 ch.valid_from::text AS valid_from, ch.valid_to::text AS valid_to,
                 ch.created_by, ch.created_at,
                 CASE ch.scope_kind WHEN 'client' THEN 1 WHEN 'site' THEN 2 ELSE 3 END AS level_rank,
                 ${CHAIN_SCOPE_SELECT}
            FROM approval_chain ch
            ${CHAIN_SCOPE_JOINS}
           WHERE ch.archived_at IS NULL
        ) chains`,
        where: filters.join(' AND '),
        values,
        orderBy: ['level_rank ASC', 'scope_name_ar ASC', 'valid_from ASC', 'id ASC'],
        mapRow: (raw) => raw as unknown as ChainDbRow,
        mapTotals: () => ({}),
        page: pageOf(query),
      })
      return { ...result, rows: await chainReadModels(pool, result.rows, today()) }
    },

    // PD-720 §5. Every department open today under the client, its site and its effective chain.
    // A coverage row is a department whose day has no usable chain, or whose chain ends soon with
    // nothing valid to fall back to.
    async chainCoverage(query: ChainCoverageQuery, legalEntityId: string): Promise<ChainCoverageResponse> {
      const pool = appPool()
      const asOf = today()
      const endingBy = addDays(asOf, query.ending_within_days)
      const { rows: departments } = await pool.query<{
        department_id: string
        department_name_ar: string
        site_id: string
        site_name_ar: string
        client_id: string
        client_name_ar: string
        chain_id: string | null
        chain_scope_kind: ApprovalChainRow['scope_kind'] | null
        valid_to: string | null
      }>(
        `SELECT d.id AS department_id, d.name_ar AS department_name_ar,
                s.id AS site_id, s.name_ar AS site_name_ar,
                c.id AS client_id, c.name_ar AS client_name_ar,
                ch.id AS chain_id, ch.scope_kind AS chain_scope_kind, ch.valid_to::text AS valid_to
           FROM department d
           ${ACTIVE_DEPARTMENT_JOINS}
           LEFT JOIN LATERAL (SELECT attendance_effective_chain_id(d.legal_entity_id, d.id, $2::date) AS id) effective ON true
           LEFT JOIN approval_chain ch ON ch.id = effective.id
          WHERE d.legal_entity_id = $1
            AND d.opened_on <= $2::date AND (d.closed_on IS NULL OR $2::date < d.closed_on)
          ORDER BY c.name_ar, s.name_ar, d.name_ar, d.id`,
        [legalEntityId, asOf],
      )
      const isValid = memoizedChainValidity(pool)
      const rows: ChainCoverageRow[] = []
      for (const department of departments) {
        const scope = {
          department_id: department.department_id,
          department_name_ar: department.department_name_ar,
          site_id: department.site_id,
          site_name_ar: department.site_name_ar,
          client_id: department.client_id,
          client_name_ar: department.client_name_ar,
        }
        if (department.chain_id === null) {
          rows.push({ ...scope, reason: 'missing', chain_id: null, chain_scope_kind: null, valid_to: null })
          continue
        }
        const chain = { chain_id: department.chain_id, chain_scope_kind: department.chain_scope_kind, valid_to: department.valid_to }
        if (!(await isValid(department.chain_id))) {
          rows.push({ ...scope, reason: 'invalid', ...chain })
          continue
        }
        // Fallback counts: a department override that ends onto a valid client chain is not ending soon.
        if (department.valid_to !== null && department.valid_to <= endingBy) {
          const { rows: fallbackRows } = await pool.query<{ id: string | null }>(
            'SELECT attendance_effective_chain_id($1, $2, $3::date) AS id',
            [legalEntityId, department.department_id, department.valid_to],
          )
          const fallback = fallbackRows[0]?.id ?? null
          if (fallback === null || !(await isValid(fallback))) {
            rows.push({ ...scope, reason: 'ending_soon', ...chain })
          }
        }
      }
      return { rows }
    },

    // PD-720 §5. One client's inheritance tree on one day. Each level's own chain is the chain set
    // at exactly that scope; each department's effective chain comes from the DB function.
    async tree(query: ApprovalChainTreeQuery, legalEntityId: string): Promise<ApprovalChainTreeResponse | null> {
      const pool = appPool()
      const asOf = query.date ?? today()
      const { rows: clientRows } = await pool.query<{ id: string; name_ar: string }>(
        'SELECT id, name_ar FROM client WHERE id = $1 AND legal_entity_id = $2',
        [query.client_id, legalEntityId],
      )
      const client = clientRows[0]
      if (!client) return null
      const { rows: sites } = await pool.query<{ id: string; name_ar: string }>(
        `SELECT id, name_ar FROM site
          WHERE legal_entity_id = $1 AND client_id = $2 AND archived_at IS NULL
          ORDER BY name_ar, id`,
        [legalEntityId, client.id],
      )
      const { rows: departments } = await pool.query<{
        id: string
        name_ar: string
        site_id: string
        effective_id: string | null
      }>(
        `SELECT d.id, d.name_ar, d.site_id,
                attendance_effective_chain_id(d.legal_entity_id, d.id, $3::date) AS effective_id
           FROM department d
           JOIN site s ON s.id = d.site_id AND s.legal_entity_id = d.legal_entity_id AND s.archived_at IS NULL
          WHERE d.legal_entity_id = $1 AND s.client_id = $2
            AND d.opened_on <= $3::date AND (d.closed_on IS NULL OR $3::date < d.closed_on)
          ORDER BY d.name_ar, d.id`,
        [legalEntityId, client.id, asOf],
      )
      const effectiveIds = [...new Set(departments.map((department) => department.effective_id).filter((value): value is string => value !== null))]
      const { rows: chainRows } = await pool.query<ChainRefDbRow & { scope_kind: ApprovalChainRef['scope_kind'] }>(
        `SELECT ch.id, ch.name_ar, ch.scope_kind, ch.scope_ref,
                ch.valid_from::text AS valid_from, ch.valid_to::text AS valid_to,
                (SELECT count(*)::int FROM approval_station st WHERE st.chain_id = ch.id) AS station_count
           FROM approval_chain ch
          WHERE ch.legal_entity_id = $1 AND ch.archived_at IS NULL
            AND ch.valid_from <= $2::date AND (ch.valid_to IS NULL OR $2::date < ch.valid_to)
            AND ((ch.scope_kind = 'client' AND ch.scope_ref = $3)
              OR (ch.scope_kind = 'site' AND ch.scope_ref = ANY($4::text[]))
              OR (ch.scope_kind = 'department' AND ch.scope_ref = ANY($5::text[]))
              OR ch.id = ANY($6::text[]))`,
        [legalEntityId, asOf, client.id, sites.map((site) => site.id), departments.map((department) => department.id), effectiveIds],
      )
      const chainById = new Map(chainRows.map((row) => [row.id, row]))
      const clientChain = chainRows.find((row) => row.scope_kind === 'client' && row.scope_ref === client.id)
      const siteChain = (siteId: string) => chainRows.find((row) => row.scope_kind === 'site' && row.scope_ref === siteId)
      const departmentChain = (departmentId: string) => chainRows.find((row) => row.scope_kind === 'department' && row.scope_ref === departmentId)
      const isValid = memoizedChainValidity(pool)

      const siteNodes: ApprovalChainTreeResponse['sites'] = []
      for (const site of sites) {
        const departmentNodes: ApprovalChainTreeResponse['sites'][number]['departments'] = []
        for (const department of departments.filter((candidate) => candidate.site_id === site.id)) {
          const effective = department.effective_id === null ? undefined : chainById.get(department.effective_id)
          const source = effective?.scope_kind ?? 'none'
          // Only a department with its own chain overrides anything: it replaces the next less specific
          // level that has a chain on the day. A department that inherits replaces nothing.
          const ownChain = departmentChain(department.id)
          const overrides = ownChain ? (siteChain(site.id) ? 'site' : clientChain ? 'client' : null) : null
          departmentNodes.push({
            id: department.id,
            name_ar: department.name_ar,
            own_chain: chainRefOf(ownChain),
            effective: {
              chain: chainRefOf(effective),
              source,
              valid: effective ? await isValid(effective.id) : false,
            },
            overrides,
          })
        }
        const ownSiteChain = siteChain(site.id)
        siteNodes.push({
          id: site.id,
          name_ar: site.name_ar,
          own_chain: chainRefOf(ownSiteChain),
          overrides: ownSiteChain && clientChain ? 'client' : null,
          departments: departmentNodes,
        })
      }
      return {
        client: { id: client.id, name_ar: client.name_ar, chain: chainRefOf(clientChain) },
        sites: siteNodes,
      }
    },

    async get(id: string): Promise<ApprovalChainWithStations> {
      return loadChainWithStations(appPool(), id)
    },

    async create(input: CreateApprovalChainInput, by: WriteContext): Promise<ApprovalChainWithStations> {
      const pool = appPool()
      // Resolved once, up front: needed both for the INSERT (explicit, never left
      // to the column DEFAULT, so this function and the 23P01 branch below always
      // agree on it) and for `findStandingChain` if the write collides. Routes
      // supply the caller's tenant; seed/system callers retain the DB default.
      const entityRows = by.legalEntityId
        ? []
        : (await pool.query('SELECT default_legal_entity_id() AS id')).rows as Array<{ id: string }>
      const legalEntityId = by.legalEntityId ?? entityRows[0]?.id
      if (!legalEntityId) throw new Error('create: default_legal_entity_id() returned no row')
      const mismatches = await validateAttendanceChain(
        pool,
        legalEntityId,
        input.scope_kind,
        input.scope_ref,
        input.stations,
        input.valid_from,
      )
      if (mismatches.length > 0) throw validationFailed(mismatches)

      return inTransaction(async (tx) => {
        const chainId = ulid()
        try {
          await tx.query(
            `INSERT INTO approval_chain
               (id, legal_entity_id, scope_kind, scope_ref, name_ar, valid_from, created_by)
             VALUES ($1, $2, $3, $4, $5, $6::date, $7)`,
            [
              chainId,
              legalEntityId,
              input.scope_kind,
              input.scope_ref,
              input.name_ar,
              input.valid_from,
              by.actorId,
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
        const after = await loadChainWithStations(tx, chainId)
        await auditChainVersion(by, null, after, stationDiff([], after.stations, input.stations), by.reason?.trim() || 'إنشاء سلسلة اعتماد')
        return after
      })
    },

    async fork(
      id: string,
      input: UpdateApprovalChainInput,
      by: WriteContext,
    ): Promise<ApprovalChainWithStations> {
      const reason = input.reason?.trim()
      if (!reason || reason.length < 3 || reason.length > 1000) {
        throw validationFailed([fieldError('reason', 'reason_required', 'a chain version requires a reason of 3–1000 characters', 'اكتب سبب إنشاء الإصدار الجديد من ٣ إلى ١٠٠٠ حرف')])
      }
      const pool = appPool()
      const oldChain = await loadChainDbRow(pool, id)
      if (!oldChain) throw new Error(`approval_chain ${id} does not exist`)

      if (input.valid_from <= oldChain.valid_from || (oldChain.valid_to !== null && input.valid_from >= oldChain.valid_to)) {
        throw validationFailed([
          fieldError('valid_from', 'fork_date', 'fork date must be inside the old chain range and after its start', 'تاريخ النسخة الجديدة يجب أن يأتي بعد بداية السلسلة وداخل فترة سريانها'),
        ])
      }
      const stationErrors = await validateAttendanceChain(
        pool,
        oldChain.legal_entity_id,
        oldChain.scope_kind,
        oldChain.scope_ref,
        input.stations,
        input.valid_from,
      )
      if (stationErrors.length > 0) throw validationFailed(stationErrors)

      return inTransaction(async (tx) => {
        const beforeStations = await loadStations(tx, id)
        const sourceIds = new Set<string>()
        for (const [index, station] of input.stations.entries()) {
          if (!station.source_station_id) continue
          if (sourceIds.has(station.source_station_id) || !beforeStations.some((candidate) => candidate.id === station.source_station_id)) {
            throw validationFailed([fieldError(`stations.${index}.source_station_id`, 'invalid_source_station', 'source station must belong to the predecessor and may only be used once', 'المحطة الأصلية يجب أن تنتمي للسلسلة الحالية وألا تتكرر')])
          }
          sourceIds.add(station.source_station_id)
        }
        // NEVER an in-place edit (0601's own comment): the OLD chain row ends at
        // the fork date; subjects already in flight keep `current_station_id`,
        // which still points at an OLD `approval_station` row — nothing to
        // migrate (spec §2.1, §1.1).
        await tx.query('UPDATE approval_chain SET valid_to = $2::date WHERE id = $1', [id, input.valid_from])

        const newChainId = ulid()
        try {
          await tx.query(
            `INSERT INTO approval_chain
               (id, legal_entity_id, scope_kind, scope_ref, name_ar, valid_from, created_by)
             VALUES ($1, $2, $3, $4, $5, $6::date, $7)`,
            [
              newChainId,
              oldChain.legal_entity_id,
              oldChain.scope_kind,
              oldChain.scope_ref,
              oldChain.name_ar,
              input.valid_from,
              by.actorId,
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
        const after = await loadChainWithStations(tx, newChainId)
        await auditChainVersion(by, { ...mapChainRow(oldChain), stations: beforeStations }, after, stationDiff(beforeStations, after.stations, input.stations), reason)
        return after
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
      const validityErrorsForCandidate = await validateAttendanceChain(
        pool,
        chain.legal_entity_id,
        chain.scope_kind,
        chain.scope_ref,
        candidateStations,
        chain.valid_from,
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

    // PD-720 §3. Ending keeps the chain's history: the scope falls back to the next level from
    // `validTo`, and an in-flight instance keeps the chain it started on.
    async end(id: string, input: EndApprovalChainInput, by: WriteContext): Promise<ApprovalChainWithStations> {
      const pool = appPool()
      const before = await loadChainDbRow(pool, id)
      if (!before || (by.legalEntityId !== undefined && before.legal_entity_id !== by.legalEntityId)) {
        throw new Error(`approval_chain ${id} does not exist`)
      }
      if (before.scope_kind === 'client') {
        throw validationFailed([fieldError('scope_kind', 'client_chain_cannot_end', 'client chains cannot be ended', 'لا يمكن إنهاء سلسلة العميل الافتراضية')])
      }
      if (input.valid_to <= before.valid_from || (before.valid_to !== null && input.valid_to >= before.valid_to)) {
        throw validationFailed([fieldError(
          'valid_to',
          'end_date',
          'end date must be after the chain starts and before its current end',
          'تاريخ الإنهاء يجب أن يكون بعد بداية السلسلة وقبل نهايتها الحالية',
        )])
      }
      const beforeStations = await loadStations(pool, id)

      return inTransaction(async (tx) => {
        await tx.query(
          'UPDATE approval_chain SET valid_to = $2::date WHERE id = $1 AND legal_entity_id = $3',
          [id, input.valid_to, before.legal_entity_id],
        )
        const after = await loadChainDbRow(tx, id)
        if (!after) throw new Error(`approval_chain ${id} UPDATE returned no row`)

        await createAuditWriter().write({
          actorId: by.actorId,
          legalEntityId: after.legal_entity_id,
          actorRole: by.actorRole,
          realm: by.realm,
          entityType: 'approval_chain',
          entityId: id,
          action: 'update',
          before: { ...mapChainRow(before), stations: beforeStations } as unknown as Record<string, unknown>,
          after: mapChainRow(after) as unknown as Record<string, unknown>,
          reason: by.reason ?? null,
          reasonCodeId: null,
          ip: by.ip ?? null,
          station: by.station ?? null,
          requestId: by.requestId,
        })
        return loadChainWithStations(tx, id)
      })
    },

    // PD-720 §3. Removing a chain archives it: the row stays (INV-10: no hard delete), it stops
    // resolving, and its dates are free again. A chain that an approval, a delegation or a view
    // receipt names is never archived; a referenced chain can only be ended. The lock, the check
    // and the archive share one transaction, so a sign that pins the chain waits here.
    async remove(id: string, by: WriteContext): Promise<void> {
      await inTransaction(async (tx) => {
        const { rows } = await tx.query<ChainDbRow & { archived: boolean }>(
          `SELECT ${CHAIN_COLUMNS}, archived_at IS NOT NULL AS archived FROM approval_chain WHERE id = $1 FOR UPDATE`,
          [id],
        )
        const chain = rows[0]
        if (!chain || chain.archived || (by.legalEntityId !== undefined && chain.legal_entity_id !== by.legalEntityId)) {
          throw new Error(`approval_chain ${id} does not exist`)
        }
        if (chain.scope_kind === 'client') {
          throw validationFailed([fieldError('scope_kind', 'client_chain_cannot_end', 'client chains cannot be removed', 'لا يمكن حذف سلسلة العميل الافتراضية')])
        }
        const stations = await loadStations(tx, id)
        const { rows: usage } = await tx.query<{ in_use: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM approval_instance WHERE chain_id = $1 AND legal_entity_id = $2)
               OR EXISTS (
                 SELECT 1 FROM delegation WHERE station_id IN (SELECT id FROM approval_station WHERE chain_id = $1 AND legal_entity_id = $2)
               )
               OR EXISTS (
                 SELECT 1 FROM station_view_receipt WHERE station_id IN (SELECT id FROM approval_station WHERE chain_id = $1 AND legal_entity_id = $2)
               ) AS in_use`,
          [id, chain.legal_entity_id],
        )
        if (usage[0]?.in_use) throw chainInUseError()

        const { rows: archivedRows } = await tx.query<{ archived_at: Date }>(
          `UPDATE approval_chain SET archived_at = now(), archived_by = $3
            WHERE id = $1 AND legal_entity_id = $2
            RETURNING archived_at`,
          [id, chain.legal_entity_id, by.actorId],
        )
        const archivedAt = archivedRows[0]?.archived_at.toISOString()
        if (!archivedAt) throw new Error(`approval_chain ${id} UPDATE returned no row`)

        await createAuditWriter().write({
          actorId: by.actorId,
          legalEntityId: chain.legal_entity_id,
          actorRole: by.actorRole,
          realm: by.realm,
          entityType: 'approval_chain',
          entityId: id,
          action: 'archive',
          before: { ...mapChainRow(chain), stations } as unknown as Record<string, unknown>,
          after: { ...mapChainRow(chain), archived_at: archivedAt, archived_by: by.actorId } as unknown as Record<string, unknown>,
          reason: by.reason ?? null,
          reasonCodeId: null,
          ip: by.ip ?? null,
          station: by.station ?? null,
          requestId: by.requestId,
        })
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
 * to obtain. The batch path also reads the site and client for its data-scope check.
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
