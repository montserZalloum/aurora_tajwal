import {
  AUDIT_ACTION_LABEL_AR,
  auditEntityLabelAr,
  DOMAIN_ERROR_CODES,
  DomainError,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'

export { registerAuditEntityScope } from './entity-scope.js'
export type { AuditEntityScopeResolver } from './entity-scope.js'

/**
 * kernel/audit — the audit spine, reason codes, and the override / exceptions-ledger
 * split (PRD §3.2.8, third meeting §5.2; spec §2.7).
 *
 * Signatures fixed in P0-T04; bodies land in P0-T06.
 */

export type AuditAction =
  | 'create'
  | 'update'
  | 'archive'
  | 'read'
  | 'login'
  | 'logout'
  | 'login_failed'
  | 'activate'
  | 'fork'
  | 'approve'
  | 'reject'
  | 'apply'
  | 'void'
  | 'export'
  | 'import'
  /** Phase 1 (migration 0107). Three things this system does that phase 0 had no word for. */
  | 'merge'
  | 'suspend'
  | 'deactivate'
  /**
   * Phase 2 (migration 0202). «قلب الروستر» — a flip closes one roster segment and opens
   * another for everybody in scope, writes a transition day both projections then read
   * FIRST, and re-opens every approved day it touched. FR-ROS-6 makes it forward-only
   * precisely because none of that can be undone by editing anything; the correction is
   * another flip. Recording it as an `update` would leave the most consequential act in
   * the rostering module indistinguishable from a corrected spelling, which is word for
   * word why 0107 added `merge`.
   */
  | 'flip'
  /**
   * A-8 (migration 0610, PD-482). Confirming or unconfirming a holiday BLOCK — the rows
   * sharing a `block_id`, or the single row whose `block_id` IS NULL. It is a governance
   * act and neither a create nor an update: the holiday's dates, name and payroll effect
   * are all unchanged, and what is being recorded is that a person said «this calendar is
   * the customer's». One event is written per holiday ROW of the block, with the row's own
   * `before`/`after` confirmation stamps and the actor, so the block reads as a set of
   * facts and not as one row that happened to be named.
   */
  | 'confirm'
  | 'unconfirm'
  /**
   * Migration 0720 (RE-006, 26 Sep QA run). `run` is a completeness check or dry
   * run executed against a rule set; `acknowledge` is a human accepting one or
   * more completeness warnings by code; `retire` is a draft or `dry_run_ready`
   * rule set withdrawn without ever activating (RE-005); `rebase` is a stale
   * draft's own edits replayed onto the current active set (RE-013).
   */
  | 'run'
  | 'acknowledge'
  | 'retire'
  | 'rebase'
  | 'delete'

export type AuditEvent = {
  id: string
  at: string
  actorId: string | null
  /** Known entity context; otherwise the writer derives the actor's entity. */
  legalEntityId?: string
  /** Expose the actor's display name beside the immutable actor id in the audit read model. */
  actorDisplayName?: string | null
  actorRole: string | null
  realm: 'staff' | 'external' | null
  entityType: string
  entityId: string | null
  action: AuditAction
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
  reasonCodeId: string | null
  ip: string | null
  station: string | null
  requestId: string | null
}

export interface AuditWriter {
  /**
   * Writes the event in the caller's transaction. `reason` is mandatory when the
   * permission being exercised is `is_sensitive`; the API returns 422 without it,
   * rather than recording a deviation nobody explained.
   */
  write(event: Omit<AuditEvent, 'id' | 'at'>): Promise<string>
  /**
   * P4-FIX-15 — the batched form: ONE `INSERT INTO audit_event` over
   * `jsonb_to_recordset` for N events, with the SAME reason/sensitivity law as `write`.
   * `isSensitive` is looked up once per distinct `(entityType, action)` in the batch, and
   * a sensitive pair missing a reason refuses the WHOLE batch (422, BR-16) before any row
   * is written — half an explained decision is worse than none. The ids are returned in
   * the input order.
   */
  writeMany(events: readonly Omit<AuditEvent, 'id' | 'at'>[]): Promise<string[]>
  query(filter: {
    legalEntityId?: string
    entityType?: string
    entityId?: string
    actorId?: string
    from?: string
    to?: string
    limit?: number
    offset?: number
    /** HTTP callers pass the canonical page window; limit/offset remain for internal callers. */
    page?: PageWindow
  }): Promise<{ rows: AuditEvent[]; total_row_count: number }>
}

export type OverrideStatus = 'proposed' | 'approved' | 'applied' | 'rejected' | 'void'

export type Override = {
  id: string
  subjectRef: Record<string, unknown>
  computedValue: unknown
  appliedValue: unknown
  /** Computed and stored before approval, so the approver sees what it costs. */
  moneyEffect: string | null
  reasonCodeId: string
  note: string | null
  status: OverrideStatus
  proposedBy: string
  approvedBy: string | null
}

/**
 * The override is the ACTION; `exception_ledger_entry` is the immutable RECORD it
 * leaves (third meeting §5.2). Applying writes a ledger entry; voiding writes the
 * reversal. Neither is ever updated — RP-3 in phase 8 reports over them, and the
 * roughly two hundred untraceable adjustments the verification analysis found are
 * exactly what this table exists to make impossible to repeat.
 */
export interface OverrideService {
  propose(input: {
    subjectRef: Record<string, unknown>
    computedValue: unknown
    appliedValue: unknown
    /**
     * The money the deviation costs, as a Money string, computed by the module that
     * owns the subject and passed in HERE — at proposal time, not at approval time.
     * BR-16's whole point is that the approver sees the number before saying yes.
     * Null only where the subject is not monetary (an attendance correction, say).
     */
    moneyEffect: string | null
    reasonCodeId: string
    note?: string
    proposedBy: string
    /** Provenance carried by a standing-register import (Phase 8 spec §2.8, R-16). */
    sourceRef?: string | null
    /** Groups rows proposed by one standing-register migration (R-16, W2-4). */
    migrationId?: string | null
    /** Billing supplies this so the override and its ledger entry stay tenant-local. */
    legalEntityId?: string | null
  }): Promise<Override>
  approve(id: string, by: string, reason: string, legalEntityId?: string): Promise<Override>
  reject(id: string, by: string, reason: string): Promise<Override>
  apply(id: string, by: string, legalEntityId?: string): Promise<Override>
  void(id: string, by: string, reasonCodeId: string): Promise<Override>
}

export type ExceptionLedgerEntry = {
  id: string
  overrideId: string
  kind: 'applied' | 'reversal'
  at: string
  actorId: string
  subjectRef: Record<string, unknown>
  computedValue: unknown
  appliedValue: unknown
  delta: string | null
  reasonCodeId: string
  note: string | null
}

// ------------------------------------------------------------------ factories

type AuditRow = {
  id: string
  at: Date | string
  actor_id: string | null
  actor_display_name: string | null
  actor_role: string | null
  realm: 'staff' | 'external' | null
  entity_type: string
  entity_id: string | null
  action: AuditAction
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
  reason_code_id: string | null
  ip: string | null
  station: string | null
  request_id: string | null
}

function mapAuditRow(row: AuditRow): AuditEvent {
  return {
    id: row.id,
    at: row.at instanceof Date ? row.at.toISOString() : String(row.at),
    actorId: row.actor_id,
    actorDisplayName: row.actor_display_name,
    actorRole: row.actor_role,
    realm: row.realm,
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    before: row.before,
    after: row.after,
    reason: row.reason,
    reasonCodeId: row.reason_code_id,
    ip: row.ip,
    station: row.station,
    requestId: row.request_id,
  }
}

/** Builds the WHERE clause for `query()` — every clause is optional and additive. */
function buildAuditFilter(filter: {
  legalEntityId?: string
  entityType?: string
  entityId?: string
  actorId?: string
  from?: string
  to?: string
}): { where: string; values: unknown[] } {
  const conditions: string[] = []
  const values: unknown[] = []
  if (filter.legalEntityId) {
    values.push(filter.legalEntityId)
    conditions.push(`a.legal_entity_id = $${values.length}`)
  }
  if (filter.entityType) {
    values.push(filter.entityType)
    conditions.push(`a.entity_type = $${values.length}`)
  }
  if (filter.entityId) {
    values.push(filter.entityId)
    conditions.push(`a.entity_id = $${values.length}`)
  }
  if (filter.actorId) {
    values.push(filter.actorId)
    conditions.push(`a.actor_id = $${values.length}`)
  }
  if (filter.from) {
    values.push(filter.from)
    conditions.push(`a.at >= $${values.length}`)
  }
  if (filter.to) {
    values.push(filter.to)
    conditions.push(`a.at < $${values.length}`)
  }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values }
}

/**
 * `permission.is_sensitive`, looked up by the event's own `entity_type` and
 * `action` — `WHERE entity = entity_type AND action = action` (spec §2.7, the
 * audit-spine gate's own docstring). The module the event does not carry is not
 * part of the lookup, so `bool_or` covers the case where more than one module's
 * permission shares an (entity, action) pair: any of them flagging it sensitive
 * is enough to demand a reason.
 */
async function isSensitive(tx: Tx, entityType: string, action: AuditAction): Promise<boolean> {
  const { rows } = await tx.query<{ is_sensitive: boolean }>(
    `SELECT COALESCE(bool_or(is_sensitive), false) AS is_sensitive
       FROM permission
      WHERE entity = $1 AND action = $2`,
    [entityType, action],
  )
  return rows[0]?.is_sensitive ?? false
}

export function createAuditWriter(): AuditWriter {
  /**
   * The one audit write path (P4-FIX-15): `write` is the one-event case, so the two
   * cannot drift. Sensitivity is judged per distinct `(entity_type, action)` pair and
   * every event is checked BEFORE the batch inserts, so a refused batch writes nothing.
   */
  async function writeMany(
    events: readonly Omit<AuditEvent, 'id' | 'at'>[],
  ): Promise<string[]> {
    if (events.length === 0) return []

    // INV-8 / BR-16: whitespace is not a reason. A form that submits a space
    // satisfies a NOT NULL check and satisfies nobody who reads the row later.
    const normalized = events.map((event) => ({
      ...event,
      reason: event.reason && event.reason.trim() !== '' ? event.reason : null,
    }))

    // Runs in the caller's ambient transaction if one is open (Repository.
    // writeAudited joins it via AsyncLocalStorage), or opens its own single-
    // statement transaction otherwise — which is exactly what every gate spec
    // here does, calling the writer directly with no request in flight.
    return inTransaction(async (tx) => {
      // ONE `isSensitive` lookup per distinct `(entity_type, action)` in the batch.
      const pairs = new Map<string, { entityType: string; action: AuditAction }>()
      for (const event of normalized) {
        pairs.set(`${event.entityType}\u0000${event.action}`, {
          entityType: event.entityType,
          action: event.action,
        })
      }
      const sensitiveByPair = new Map<string, boolean>()
      for (const [key, pair] of pairs) {
        sensitiveByPair.set(key, await isSensitive(tx, pair.entityType, pair.action))
      }

      for (const event of normalized) {
        if (sensitiveByPair.get(`${event.entityType}\u0000${event.action}`)) {
          if (!event.reason) {
            throw new DomainError({
              code: DOMAIN_ERROR_CODES.ReasonRequired,
              status: 422,
              messageAr:
                `السبب مطلوب لإجراء حساس: ${auditEntityLabelAr(event.entityType)} — ` +
                `${AUDIT_ACTION_LABEL_AR[event.action]}`,
              messageEn:
                `reason is required for the sensitive action ${event.entityType}.${event.action} ` +
                '(BR-16) — nothing was recorded',
              details: { entityType: event.entityType, action: event.action },
            })
          }
        }
      }

      const payload = normalized.map((event) => ({
        id: ulid(),
        actor_id: event.actorId,
        legal_entity_id: event.legalEntityId ?? null,
        actor_role: event.actorRole,
        realm: event.realm,
        entity_type: event.entityType,
        entity_id: event.entityId,
        action: event.action,
        before: event.before,
        after: event.after,
        reason: event.reason,
        reason_code_id: event.reasonCodeId,
        ip: event.ip,
        station: event.station,
        request_id: event.requestId,
      }))

      await tx.query(
        `INSERT INTO audit_event
           (id, actor_id, legal_entity_id, actor_role, realm, entity_type, entity_id, action,
            before, after, reason, reason_code_id, ip, station, request_id)
         SELECT m.id, m.actor_id,
                COALESCE(m.legal_entity_id,
                         (SELECT u.legal_entity_id FROM user_account u WHERE u.id = m.actor_id),
                         default_legal_entity_id()),
                m.actor_role, m.realm, m.entity_type, m.entity_id, m.action,
                m.before::jsonb, m.after::jsonb, m.reason, m.reason_code_id, m.ip::inet,
                m.station, m.request_id
           FROM jsonb_to_recordset($1::jsonb) AS m(
             id text, actor_id text, legal_entity_id text, actor_role text, realm text, entity_type text,
             entity_id text, action text, before jsonb, after jsonb, reason text,
             reason_code_id text, ip text, station text, request_id text)`,
        [JSON.stringify(payload)],
      )

      return payload.map((event) => event.id)
    })
  }

  return {
    async write(event) {
      const [id] = await writeMany([event])
      return id as string
    },

    writeMany,

    async query(filter) {
      const { where, values } = buildAuditFilter(filter)
      const page = filter.page ?? {
        page: 1,
        limit: filter.limit ?? 50,
        offset: filter.offset ?? 0,
      }
      // The actor's display name rides along (the names programme); `buildAuditFilter`
      // qualifies its columns as `a.` so nothing is ambiguous across the join.
      const result = await pagedList<AuditEvent>(appPool(), {
        select: 'a.id, a.at, a.actor_id, a.actor_role, a.realm, a.entity_type, a.entity_id, a.action, '
          + 'a.before, a.after, a.reason, a.reason_code_id, host(a.ip) AS ip, a.station, a.request_id, '
          + "CASE WHEN actor.is_system THEN 'النظام' ELSE actor.display_name END AS actor_display_name",
        from: 'audit_event a LEFT JOIN user_account actor ON actor.id = a.actor_id',
        where: where || undefined,
        values,
        orderBy: ['at DESC', 'id DESC'],
        mapRow: (raw) => mapAuditRow(raw as unknown as AuditRow),
        page,
      })
      return { rows: result.rows, total_row_count: result.total_row_count }
    },
  }
}

type OverrideDbRow = {
  id: string
  legal_entity_id: string
  subject_ref: Record<string, unknown>
  computed_value: unknown
  applied_value: unknown
  money_effect: string | null
  reason_code_id: string
  note: string | null
  status: OverrideStatus
  proposed_by: string
  approved_by: string | null
}

/** The columns `Override` needs — `RETURNING` this list keeps every branch in sync. */
const OVERRIDE_COLUMNS =
  'id, legal_entity_id, subject_ref, computed_value, applied_value, money_effect, reason_code_id, note, ' +
  'status, proposed_by, approved_by'

function mapOverride(row: OverrideDbRow): Override {
  return {
    id: row.id,
    subjectRef: row.subject_ref,
    computedValue: row.computed_value,
    appliedValue: row.applied_value,
    moneyEffect: row.money_effect,
    reasonCodeId: row.reason_code_id,
    note: row.note,
    status: row.status,
    proposedBy: row.proposed_by,
    approvedBy: row.approved_by,
  }
}

/**
 * The state machine lives twice on purpose: migration 0004's CHECK constraints make
 * the illegal states unreachable no matter who writes the row, and the `WHERE
 * status = '…'` guards here turn "the database refused" into a clear error at the
 * call that caused it, before the CHECK even has to fire.
 */
/**
 * Approving or rejecting an override is a SENSITIVE action, and `override` has no
 * column to put its reason in — deliberately: `reason_code_id` belongs to the
 * proposal, and the approver's reason is a different fact about a different moment.
 * Its home is the audit spine, which is what the audit spine is for.
 *
 * So the reason is required here (ReasonRequired, 422, the same refusal any other
 * sensitive action gets) and recorded as an `audit_event` in the SAME transaction
 * as the status change. Accepting the argument and dropping it — which is what an
 * unused parameter amounts to — would mean "override.approve is sensitive" was true
 * of the permission check and false of the record.
 */
async function transition(
  id: string,
  by: string,
  reason: string,
  step: { action: 'approve' | 'reject'; from: string; sql: string; tenantSql?: string },
  legalEntityId?: string,
): Promise<Override> {
  if (!reason || !reason.trim()) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ReasonRequired,
      status: 422,
      messageAr: 'سبب القرار مطلوب',
      messageEn: `override.${step.action} is a sensitive action and requires a reason`,
      details: { override_id: id, action: step.action },
    })
  }
  return inTransaction(async (tx) => {
    const { rows } = await tx.query<OverrideDbRow>(
      legalEntityId && step.tenantSql ? step.tenantSql : step.sql,
      legalEntityId && step.tenantSql ? [id, by, legalEntityId] : [id, by],
    )
    const row = rows[0]
    if (!row) {
      throw new Error(`override ${id} cannot be ${step.action}d: not found, or not ${step.from}`)
    }
    const before = { status: step.from }
    await createAuditWriter().write({
      actorId: by,
      legalEntityId: row.legal_entity_id,
      actorRole: null,
      realm: 'staff',
      entityType: 'override',
      entityId: id,
      action: step.action,
      before,
      after: { status: row.status },
      reason,
      reasonCodeId: row.reason_code_id,
      ip: null,
      station: null,
      requestId: null,
    })
    return mapOverride(row)
  })
}

export function createOverrideService(): OverrideService {
  return {
    async propose(input) {
      const id = ulid()
      return inTransaction(async (tx) => {
        const { rows } = await tx.query<OverrideDbRow>(
          `INSERT INTO "override"
             (id, legal_entity_id, subject_ref, computed_value, applied_value, money_effect,
              reason_code_id, note, proposed_by, source_ref, migration_id)
           VALUES ($1, COALESCE($9::text, default_legal_entity_id()), $2::jsonb, $3::jsonb,
                   $4::jsonb, $5, $6, $7, $8, $10, $11)
           RETURNING ${OVERRIDE_COLUMNS}`,
          [
            id,
            JSON.stringify(input.subjectRef),
            JSON.stringify(input.computedValue),
            JSON.stringify(input.appliedValue),
            input.moneyEffect,
            input.reasonCodeId,
            input.note ?? null,
            input.proposedBy,
            input.legalEntityId ?? null,
            input.sourceRef ?? null,
            input.migrationId ?? null,
          ],
        )
        const row = rows[0]
        if (!row) throw new Error(`override ${id} was not created`)
        return mapOverride(row)
      })
    },

    async approve(id, by, reason, legalEntityId) {
      return transition(id, by, reason, {
        action: 'approve',
        from: 'proposed',
        sql: `UPDATE "override"
                 SET status = 'approved', approved_by = $2, approved_at = now()
               WHERE id = $1 AND status = 'proposed'
               RETURNING ${OVERRIDE_COLUMNS}`,
        tenantSql: `UPDATE "override"
                       SET status = 'approved', approved_by = $2, approved_at = now()
                     WHERE id = $1 AND legal_entity_id = $3 AND status = 'proposed'
                     RETURNING ${OVERRIDE_COLUMNS}`,
      }, legalEntityId)
    },

    async reject(id, by, reason) {
      return transition(id, by, reason, {
        action: 'reject',
        from: 'proposed',
        sql: `UPDATE "override"
                 SET status = 'rejected', rejected_by = $2, rejected_at = now()
               WHERE id = $1 AND status = 'proposed'
               RETURNING ${OVERRIDE_COLUMNS}`,
      })
    },

    async apply(id, by, legalEntityId) {
      return inTransaction(async (tx) => {
        // The override row has no `applied_by` column — BR-16 only asks it to
        // remember who APPROVED, forever (even voided). Who actually ran apply()
        // (phase 5: often a payroll job, not the approver) is carried to the
        // `override_to_ledger` trigger through this transaction-local setting;
        // migration 0009's trigger falls back to `approved_by` if it is unset,
        // which is what a direct SQL transition (bypassing this service) does.
        await tx.query('SELECT set_config($1, $2, true)', ['tajwal.ledger_actor_id', by])
        const { rows } = await tx.query<OverrideDbRow>(
          legalEntityId
            ? `UPDATE "override"
                  SET status = 'applied', applied_at = now()
                WHERE id = $1 AND legal_entity_id = $2 AND status = 'approved'
                RETURNING ${OVERRIDE_COLUMNS}`
            : `UPDATE "override"
                  SET status = 'applied', applied_at = now()
                WHERE id = $1 AND status = 'approved'
                RETURNING ${OVERRIDE_COLUMNS}`,
          legalEntityId ? [id, legalEntityId] : [id],
        )
        const row = rows[0]
        if (!row) throw new Error(`override ${id} cannot be applied: not found, or not approved`)
        return mapOverride(row)
      })
    },

    async void(id, by, reasonCodeId) {
      return inTransaction(async (tx) => {
        await tx.query('SELECT set_config($1, $2, true)', ['tajwal.ledger_actor_id', by])
        const { rows } = await tx.query<OverrideDbRow>(
          `UPDATE "override"
              SET status = 'void', voided_by = $2, voided_at = now(), void_reason_code_id = $3
            WHERE id = $1 AND status = 'applied'
            RETURNING ${OVERRIDE_COLUMNS}`,
          [id, by, reasonCodeId],
        )
        const row = rows[0]
        if (!row) throw new Error(`override ${id} cannot be voided: not found, or not applied`)
        return mapOverride(row)
      })
    },
  }
}
