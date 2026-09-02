import { ulid } from 'ulid'
import type {
  CreateDelegationInput,
  DelegationRow,
  DelegationsQuery,
  RevokeDelegationInput,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction } from '../../platform/db/tx.js'
import type { DelegationService } from './phase1.js'
import { isoRequired, iso, requireReason, writeAudit } from './external.service.js'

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
       d.to_user_id, t.display_name AS to_display_name, d.scope_ref, d.station_id,
       d.from_date::text AS from_date, d.to_date::text AS to_date, d.reason,
       d.created_by, d.created_at, d.revoked_at, d.revoked_by, d.revoked_reason`

const FROM = `FROM delegation d
       JOIN user_account f ON f.id = d.from_user_id
       JOIN user_account t ON t.id = d.to_user_id`

type DelegationDbRow = {
  id: string
  from_user_id: string
  from_display_name: string
  to_user_id: string
  to_display_name: string
  scope_ref: string
  station_id: string | null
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
    station_id: row.station_id,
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

class PgDelegationService implements DelegationService {
  async list(query: DelegationsQuery): Promise<{ rows: DelegationRow[]; total_row_count: number }> {
    const values: unknown[] = []
    let where = ''
    if (query.scope) {
      values.push(query.scope)
      where = `WHERE d.scope_ref = $${values.length}`
    }
    const pool = appPool()
    const [{ rows: countRows }, { rows }] = await Promise.all([
      pool.query<{ count: string }>(`SELECT count(*)::text AS count ${FROM} ${where}`, values),
      pool.query<DelegationDbRow>(
        `SELECT ${COLUMNS} ${FROM} ${where} ORDER BY d.from_date DESC, d.id`,
        values,
      ),
    ])
    return {
      rows: rows.map(mapRow),
      total_row_count: Number(countRows[0]?.count ?? '0'),
    }
  }

  async create(input: CreateDelegationInput, by: string): Promise<DelegationRow> {
    // Sensitive (§5.8): the audit reads better than the dates ever will —
    // "annual leave, 12 days" is what somebody will actually ask about later.
    const reason = requireReason(input.reason, 'iam.delegation.create')
    const id = ulid()
    await withTransaction(async (tx) => {
      // `to_date` is NOT NULL and the range is INCLUSIVE at both ends
      // (`delegation_range`: from_date <= to_date) — a delegation is a span of working
      // days a human types, not the half-open version interval of a dated grant table.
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
    })
    return rowOf(id)
  }

  async revoke(id: string, input: RevokeDelegationInput, by: string): Promise<DelegationRow> {
    const reason = requireReason(input.reason, 'iam.delegation.revoke')
    await withTransaction(async (tx) => {
      // Archival like every other withdrawal here: the row STAYS, because a delegation
      // that was used and then deleted is an approval nobody can account for.
      // `delegation_revocation_has_reason` enforces the pairing from underneath.
      const { rowCount } = await tx.query(
        `UPDATE delegation
            SET revoked_at = now(), revoked_by = $2, revoked_reason = $3
          WHERE id = $1 AND revoked_at IS NULL`,
        [id, by, reason],
      )
      if (rowCount === 0) throw new Error(`delegation ${id} does not exist or is already revoked`)
      await writeAudit({
        actorId: by,
        realm: 'staff',
        entityType: 'delegation',
        entityId: id,
        action: 'archive',
        after: { revoked_by: by },
        reason,
      })
    })
    return rowOf(id)
  }
}

export function createDelegationServiceImpl(): DelegationService {
  return new PgDelegationService()
}
