import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type CreateDelegationInput,
  type DelegationRow,
  type DelegationsQuery,
  type FieldError,
  type RevokeDelegationInput,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { type Tx, withTransaction } from '../../platform/db/tx.js'
import { pagedList } from '../../platform/http/pagination.js'
import { today } from '../../platform/time.js'
import type { DelegationService } from './phase1.js'
import { isoRequired, iso, requireReason, writeAudit, writeNotification } from './external.service.js'

/**
 * FR-WFL-2 delegations — CRUD ONLY (spec §1.5, `phase1.ts`'s `DelegationService`).
 *
 * Nothing in phase 1 consults a delegation. PHASE 6 puts it on the approval action so
 * the record shows who acted FOR whom, because cover for a holiday must not read
 * afterwards as the covering manager having approved his own site. There is
 * deliberately no `effectiveApproverFor()` here: a consulting method written now is a
 * method some phase-1 caller quietly starts trusting before the approval path that
 * honours it exists.
 *
 * Both display names are on the row because "U-114 → U-131" is not a sentence anyone
 * can check, and the person checking is looking for a name he recognises.
 */

const COLUMNS = `d.id, d.from_user_id, f.display_name AS from_display_name,
       d.to_user_id, t.display_name AS to_display_name, d.scope_ref,
       COALESCE(le.name_ar, cl.name_ar, si.name_ar, de.name_ar, wp.name) AS scope_label,
       d.station_id, station_role.name_ar AS station_name_ar,
       d.from_date::text AS from_date, d.to_date::text AS to_date, d.reason,
       d.created_by, d.created_at, d.revoked_at, d.revoked_by, d.revoked_reason`

const FROM = `FROM delegation d
       JOIN user_account f ON f.id = d.from_user_id AND f.is_system = false
       JOIN user_account t ON t.id = d.to_user_id AND t.is_system = false
       LEFT JOIN legal_entity le ON le.id = d.scope_ref
       LEFT JOIN client cl ON cl.id = d.scope_ref
       LEFT JOIN site si ON si.id = d.scope_ref
       LEFT JOIN department de ON de.id = d.scope_ref
       LEFT JOIN work_package wp ON wp.id = d.scope_ref
       LEFT JOIN approval_station station ON station.id = d.station_id
       LEFT JOIN role station_role ON station_role.id = station.role_id`

type DelegationDbRow = {
  id: string
  from_user_id: string
  from_display_name: string
  to_user_id: string
  to_display_name: string
  scope_ref: string
  scope_label: string | null
  station_id: string | null
  station_name_ar: string | null
  from_date: string
  to_date: string
  reason: string
  created_by: string
  created_at: Date
  revoked_at: Date | null
  revoked_by: string | null
  revoked_reason: string | null
}

function mapRow(row: DelegationDbRow): DelegationRow {
  return {
    id: row.id,
    from_user_id: row.from_user_id,
    from_display_name: row.from_display_name,
    to_user_id: row.to_user_id,
    to_display_name: row.to_display_name,
    scope_ref: row.scope_ref,
    scope_label: row.scope_label,
    station_id: row.station_id,
    station_name_ar: row.station_name_ar,
    from_date: row.from_date,
    to_date: row.to_date,
    reason: row.reason,
    created_by: row.created_by,
    created_at: isoRequired(row.created_at, 'delegation.created_at'),
    revoked_at: iso(row.revoked_at),
    revoked_by: row.revoked_by,
    revoked_reason: row.revoked_reason,
  }
}

async function rowOf(id: string): Promise<DelegationRow> {
  const { rows } = await appPool().query<DelegationDbRow>(
    `SELECT ${COLUMNS} ${FROM} WHERE d.id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`delegation ${id} does not exist`)
  return mapRow(row)
}

// ------------------------------------------------------- self-service creation

// pg's `check_violation` — 0603's `delegation_check_same_realm` trigger.
const CHECK_VIOLATION = '23514'

function pgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function pgErrorMessage(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('message' in error)) return ''
  const message = (error as { message: unknown }).message
  return typeof message === 'string' ? message : ''
}

async function displayNamesFor(tx: Tx, ids: readonly string[]): Promise<Map<string, string>> {
  const { rows } = await tx.query<{ id: string; display_name: string }>(
    'SELECT id, display_name FROM user_account WHERE id = ANY($1::text[]) AND is_system = false',
    [[...new Set(ids)]],
  )
  const names = new Map(rows.map((row) => [row.id, row.display_name]))
  for (const id of ids) {
    if (!names.has(id)) throw new Error(`delegation user ${id} does not exist`)
  }
  return names
}

function fieldError(path: string, code: string, messageEn: string, messageAr: string): FieldError {
  return { path, code, message_en: messageEn, message_ar: messageAr }
}

function validationFailed(fields: FieldError[]): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'فشل التحقق من صحة طلب التفويض',
    messageEn: `delegation request failed validation: ${fields.map((f) => `${f.path}: ${f.message_en}`).join('; ')}`,
    details: { fields },
  })
}

/** `errors.ts`'s own comment: none of this phase-6 workflow/delegation codes carry a
 *  typed subclass — a small, self-describing detail object built inline, the same
 *  shape `approval.service.ts`'s own error builders use. */
function delegationCrossesRealm(fromUserId: string, toUserId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.DelegationCrossesRealm,
    status: 422,
    messageAr: 'لا يمكن أن يعبر التفويض بين نطاقي الموظفين والعملاء',
    messageEn: `delegation crosses realms: ${fromUserId} and ${toUserId} are not in the same realm`,
    details: { fields: [fieldError('to_user_id', 'realm_mismatch', 'must be in the same realm as from_user_id', 'يجب أن يكون في نفس نطاق from_user_id')] },
  })
}

/**
 * `scope_ref`'s own ancestor chain — mirrors `notifications/router.ts`'s
 * `coveringScopesFor` (the same org-hierarchy walk `legal_entity ⊇ client ⊇ site
 * ⊇ department`, `work_package` under `client`), re-implemented HERE rather than
 * imported: `kernel` modules never depend on `surfaces` modules (CONVENTIONS §1),
 * and `delegation.scope_ref` (0105) carries no `scope_kind` column, so the KIND
 * must first be discovered by checking which org table actually holds the id.
 * Empty when `scopeRef` names no row in any of the five tables.
 */
async function scopeAncestors(tx: Tx, scopeRef: string): Promise<Array<{ kind: string; ref: string }>> {
  const legalEntity = await tx.query<{ id: string }>('SELECT id FROM legal_entity WHERE id = $1', [scopeRef])
  if (legalEntity.rows[0]) return [{ kind: 'legal_entity', ref: scopeRef }]

  const client = await tx.query<{ id: string; legal_entity_id: string }>(
    'SELECT id, legal_entity_id FROM client WHERE id = $1',
    [scopeRef],
  )
  if (client.rows[0]) {
    return [
      { kind: 'client', ref: scopeRef },
      { kind: 'legal_entity', ref: client.rows[0].legal_entity_id },
    ]
  }

  const site = await tx.query<{ id: string; client_id: string; legal_entity_id: string }>(
    'SELECT id, client_id, legal_entity_id FROM site WHERE id = $1',
    [scopeRef],
  )
  if (site.rows[0]) {
    return [
      { kind: 'site', ref: scopeRef },
      { kind: 'client', ref: site.rows[0].client_id },
      { kind: 'legal_entity', ref: site.rows[0].legal_entity_id },
    ]
  }

  const department = await tx.query<{ id: string; site_id: string; client_id: string; legal_entity_id: string }>(
    `SELECT d.id, d.site_id, s.client_id, s.legal_entity_id
       FROM department d JOIN site s ON s.id = d.site_id
      WHERE d.id = $1`,
    [scopeRef],
  )
  if (department.rows[0]) {
    return [
      { kind: 'department', ref: scopeRef },
      { kind: 'site', ref: department.rows[0].site_id },
      { kind: 'client', ref: department.rows[0].client_id },
      { kind: 'legal_entity', ref: department.rows[0].legal_entity_id },
    ]
  }

  const workPackage = await tx.query<{ id: string; client_id: string; legal_entity_id: string }>(
    'SELECT id, client_id, legal_entity_id FROM work_package WHERE id = $1',
    [scopeRef],
  )
  if (workPackage.rows[0]) {
    return [
      { kind: 'work_package', ref: scopeRef },
      { kind: 'client', ref: workPackage.rows[0].client_id },
      { kind: 'legal_entity', ref: workPackage.rows[0].legal_entity_id },
    ]
  }

  return []
}

/** Does `userAccountId` hold a LIVE `data_scope` row matching `scopeRef` itself or
 *  one of its ancestors, as of today? */
async function holdsScope(tx: Tx, userAccountId: string, ancestors: Array<{ kind: string; ref: string }>): Promise<boolean> {
  if (ancestors.length === 0) return false
  const day = today()
  const { rows } = await tx.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM data_scope ds
         JOIN unnest($3::text[], $4::text[]) AS anc(kind, ref)
           ON ds.scope_kind = anc.kind AND ds.scope_ref = anc.ref
        WHERE ds.user_account_id = $1 AND ds.withdrawn_at IS NULL
          AND ds.valid_from <= $2 AND (ds.valid_to IS NULL OR $2 < ds.valid_to)
     ) AS exists`,
    [userAccountId, day, ancestors.map((a) => a.kind), ancestors.map((a) => a.ref)],
  )
  return rows[0]?.exists ?? false
}

/** Does `userAccountId` hold a LIVE `user_role` grant for `stationId`'s own `role_id`? */
async function holdsStationRole(tx: Tx, userAccountId: string, stationId: string): Promise<boolean> {
  const day = today()
  const { rows } = await tx.query<{ role_id: string }>(
    'SELECT role_id FROM approval_station WHERE id = $1',
    [stationId],
  )
  const roleId = rows[0]?.role_id
  if (!roleId) return false
  const { rows: held } = await tx.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM user_role
        WHERE user_account_id = $1 AND role_id = $2 AND withdrawn_at IS NULL
          AND valid_from <= $3 AND (valid_to IS NULL OR $3 < valid_to)
     ) AS exists`,
    [userAccountId, roleId, day],
  )
  return held[0]?.exists ?? false
}

/**
 * Self-service creation's two 422s (spec §2.8: "dated, scoped to a scope_ref the
 * delegator actually holds"): `scope_ref` must be the delegator's own `data_scope`
 * or covered by a wider one they hold; a NAMED `station_id` must be a station
 * whose `role_id` the delegator holds. Runs ONLY when `input.from_user_id` is the
 * PRINCIPAL themselves — an admin (`iam.delegation.create`) creating a delegation
 * on somebody else's behalf is unchanged (PD-450's own split).
 */
async function assertSelfServiceGrants(tx: Tx, input: CreateDelegationInput): Promise<void> {
  const ancestors = await scopeAncestors(tx, input.scope_ref)
  if (!(await holdsScope(tx, input.from_user_id, ancestors))) {
    throw validationFailed([
      fieldError(
        'scope_ref',
        'not_held',
        'the delegator does not hold this scope (or a wider one covering it)',
        'لا يملك المُفوِّض هذا النطاق (أو نطاقاً أوسع يغطيه)',
      ),
    ])
  }
  if (input.station_id !== null && !(await holdsStationRole(tx, input.from_user_id, input.station_id))) {
    throw validationFailed([
      fieldError(
        'station_id',
        'role_not_held',
        'the delegator does not hold this station role',
        'لا يملك المُفوِّض دور هذه المحطة',
      ),
    ])
  }
}

class PgDelegationService implements DelegationService {
  async list(query: DelegationsQuery): Promise<{
    rows: DelegationRow[]
    total_row_count: number
    totals: { open_count: number }
  }> {
    const values: unknown[] = []
    let where: string | undefined
    if (query.scope) {
      values.push(query.scope)
      where = `d.scope_ref = $${values.length}`
    }
    return pagedList<DelegationRow, { open_count: number }>(appPool(), {
      select: COLUMNS,
      from: FROM.replace(/^FROM\s+/, ''),
      where,
      values,
      orderBy: ['from_date DESC', 'id DESC'],
      aggregates: {
        open_count: 'count(*) FILTER (WHERE revoked_at IS NULL AND CURRENT_DATE BETWEEN from_date::date AND to_date::date)::int',
      },
      mapRow: (row) => mapRow(row as unknown as DelegationDbRow),
      mapTotals: (row) => ({ open_count: Number(row.open_count ?? 0) }),
      page: { page: query.page, limit: query.limit, offset: (query.page - 1) * query.limit },
    })
  }

  async create(input: CreateDelegationInput, by: string): Promise<DelegationRow> {
    // Sensitive (§5.8): the audit reads better than the dates ever will —
    // "annual leave, 12 days" is what somebody will actually ask about later.
    const reason = requireReason(input.reason, 'iam.delegation.create')
    // Self-service (spec §2.8, PD-450): the guard OR-ed `iam.delegation.create_own`
    // into the route, so a caller reaching HERE may hold that code alone — the only
    // way to tell "the delegator creating their own" from "an admin creating one on
    // somebody else's behalf" is whether the body NAMES the caller as `from_user_id`.
    const isSelfService = input.from_user_id === by
    const id = ulid()
    await withTransaction(async (tx) => {
      if (isSelfService) await assertSelfServiceGrants(tx, input)

      // Checked BEFORE the INSERT so the envelope names the field (0603's trigger
      // catches the same fact, belt-and-suspenders, below) — spec §2.8: a delegation
      // never crosses the staff/external realm boundary.
      const { rows: realmRows } = await tx.query<{
        id: string
        realm: string
        display_name: string
      }>(
        'SELECT id, realm, display_name FROM user_account WHERE id = ANY($1::text[]) AND is_system = false',
        [[input.from_user_id, input.to_user_id]],
      )
      const displayNames = new Map(realmRows.map((row) => [row.id, row.display_name]))
      const fromRealm = realmRows.find((r) => r.id === input.from_user_id)?.realm
      const toRealm = realmRows.find((r) => r.id === input.to_user_id)?.realm
      const fromDisplayName = displayNames.get(input.from_user_id)
      const toDisplayName = displayNames.get(input.to_user_id)
      if (!fromDisplayName || !toDisplayName) {
        throw new Error('delegation users do not exist')
      }
      if (fromRealm !== undefined && toRealm !== undefined && fromRealm !== toRealm) {
        throw delegationCrossesRealm(input.from_user_id, input.to_user_id)
      }

      // `to_date` is NOT NULL and the range is INCLUSIVE at both ends
      // (`delegation_range`: from_date <= to_date) — a delegation is a span of working
      // days a human types, not the half-open version interval of a dated grant table.
      try {
        await tx.query(
          `INSERT INTO delegation
             (id, from_user_id, to_user_id, scope_ref, station_id, from_date, to_date,
              reason, created_by)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $9)`,
          [
            id,
            input.from_user_id,
            input.to_user_id,
            input.scope_ref,
            input.station_id,
            input.from_date,
            input.to_date,
            reason,
            by,
          ],
        )
      } catch (error) {
        // Belt-and-suspenders (CONVENTIONS §4, PD-461's reasoning): the pre-check
        // above is what names the field, but a raw SQLSTATE from 0603's
        // `delegation_check_same_realm` trigger is still mapped to the same domain
        // code rather than bubbling to the generic 500 branch.
        if (pgErrorCode(error) === CHECK_VIOLATION && pgErrorMessage(error).includes('delegation crosses realms')) {
          throw delegationCrossesRealm(input.from_user_id, input.to_user_id)
        }
        throw error
      }
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'delegation',
        entityId: id,
        action: 'create',
        after: {
          from_user_id: input.from_user_id,
          to_user_id: input.to_user_id,
          scope_ref: input.scope_ref,
          from_date: input.from_date,
          to_date: input.to_date,
        },
        reason,
      })
      // Spec §2.8 last line: start raises `delegation_started` to BOTH users.
      for (const recipientUserId of [input.from_user_id, input.to_user_id]) {
        await writeNotification(tx, {
          recipientUserId,
          kind: 'delegation_started',
          severity: 'info',
          titleAr: 'بدء تفويض',
          bodyAr: `تفويض من ${fromDisplayName} إلى ${toDisplayName}: ${reason}`,
          entityType: 'delegation',
          entityId: id,
          dedupeKey: `delegation_started:${id}:${recipientUserId}`,
        })
      }
    })
    return rowOf(id)
  }

  async revoke(id: string, input: RevokeDelegationInput, by: string): Promise<DelegationRow> {
    const reason = requireReason(input.reason, 'iam.delegation.revoke')
    await withTransaction(async (tx) => {
      // Archival like every other withdrawal here: the row STAYS, because a delegation
      // that was used and then deleted is an approval nobody can account for.
      // `delegation_revocation_has_reason` enforces the pairing from underneath.
      const { rows } = await tx.query<{ from_user_id: string; to_user_id: string }>(
        `UPDATE delegation
            SET revoked_at = now(), revoked_by = $2, revoked_reason = $3
          WHERE id = $1 AND revoked_at IS NULL
          RETURNING from_user_id, to_user_id`,
        [id, by, reason],
      )
      const revoked = rows[0]
      if (!revoked) throw new Error(`delegation ${id} does not exist or is already revoked`)
      const displayNames = await displayNamesFor(tx, [revoked.from_user_id, revoked.to_user_id])
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'delegation',
        entityId: id,
        action: 'archive',
        after: { revoked_by: by },
        reason,
      })
      // Spec §2.8 last line: ending (PD-451: `/revoke` IS "ending early") raises
      // `delegation_ended` to BOTH users.
      for (const recipientUserId of [revoked.from_user_id, revoked.to_user_id]) {
        await writeNotification(tx, {
          recipientUserId,
          kind: 'delegation_ended',
          severity: 'info',
          titleAr: 'إنهاء تفويض',
          bodyAr:
            `انتهى التفويض بين ${displayNames.get(revoked.from_user_id)} و ` +
            `${displayNames.get(revoked.to_user_id)}: ${reason}`,
          entityType: 'delegation',
          entityId: id,
          dedupeKey: `delegation_ended:${id}:${recipientUserId}`,
        })
      }
    })
    return rowOf(id)
  }
}

export function createDelegationServiceImpl(): DelegationService {
  return new PgDelegationService()
}
