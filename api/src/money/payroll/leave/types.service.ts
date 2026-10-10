import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  leaveConditionLabelAr,
  type CreateLeaveTypeInput,
  type LeaveContiguityError,
  type LeaveTierRow,
  type LeaveTypeResponse,
  type LeaveTypesQuery,
  type LeaveTypesResponse,
  type UpdateLeaveTypeInput,
} from '@tajwal/contracts'
import {
  leaveTierContiguityFindings,
  type LeaveTierLike,
} from '../../../kernel/rules/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { Repository, type WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import {
  LEAVE_SCOPE_COLUMNS,
  mapLeaveTierRow,
  mapLeaveTypeRow,
  missingRow,
  type LeaveTierDbRow,
  type LeaveTypeDbRow,
} from './leave-support.js'
import type { LeaveTypeService } from '../index.js'
import { missingLeaveTierScheduleError } from './errors.js'

function leaveTypeConflict(error: unknown, value: string): DomainError | null {
  if (
    typeof error !== 'object' || error === null || !('code' in error) || error.code !== '23505' ||
    !('constraint' in error) ||
    (error.constraint !== 'leave_type_entity_kind' && error.constraint !== 'leave_type_entity_name')
  ) return null
  return new DomainError({
    code: error.constraint === 'leave_type_entity_kind'
      ? DOMAIN_ERROR_CODES.LeaveTypeKindExists
      : DOMAIN_ERROR_CODES.LeaveTypeNameExists,
    status: 409,
    messageAr: error.constraint === 'leave_type_entity_kind'
      ? 'يوجد نوع إجازة آخر من التصنيف نفسه لهذه الجهة'
      : `يوجد نوع إجازة آخر باسم «${value}» لهذه الجهة`,
    messageEn: error.constraint === 'leave_type_entity_kind'
      ? 'another leave type already uses this kind for the legal entity'
      : `another leave type already uses the name ${value} for the legal entity`,
    details: { kind: 'leave_type', value },
  })
}

/**
 * A-7's leave catalogue (spec §1.4, §4; FR-PAY-15; PD-372).
 *
 * Tiers are replaced AS A SET and validated before anything is written: contiguity runs
 * PER `condition_kind` (the statutory sick schedule's tiers 2 and 3 share days 15–28 and
 * differ only by condition), and the union of the conditions must cover `[1, max]`. A gap
 * or an overlap is the A-7 inline error: 422, `details.condition_kind` and the offending
 * days — never a silent save.
 *
 * A save never DELETEs a tier row (the application role has no DELETE grant on business
 * tables, PRD-INV-10): the live ladder is archived (`archived_at`, 0515) and the new one
 * inserted, so a past approval keeps the rows it priced against.
 */

const TYPE_COLUMNS = `
  lt.id, lt.legal_entity_id, lt.kind, lt.name_ar,
  lt.annual_entitlement_days::text AS annual_entitlement_days,
  lt.accrual_rule, lt.carries_over, lt.expires_with_contract_year,
  lt.balance_cap_days::text AS balance_cap_days, lt.requires_document, lt.direct_grant,
  lt.counts_toward_rest_week, lt.archived_at, lt.created_at
`

class LeaveTypeRepository extends Repository<Record<string, unknown>> {
  protected readonly table = 'leave_type'

  /** The audited write seam, public because the service drives the transaction. */
  async audited(
    ctx: WriteContext,
    apply: (tx: Tx) => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    return await this.writeAudited({ ...ctx }, apply)
  }

  /**
   * PRD-INV-10 / 0515: the ladder is replaced as a SET by archiving every live row and
   * inserting the new one — a past approval keeps the archived row it priced against, and
   * the live set is unique per sequence through `leave_tier_type_sequence_live`.
   */
  async replaceTiers(
    tx: Tx,
    leaveTypeId: string,
    legalEntityId: string,
    tiers: CreateLeaveTypeInput['tiers'],
  ): Promise<void> {
    await tx.query(
      `UPDATE leave_tier SET archived_at = now() WHERE leave_type_id = $1 AND archived_at IS NULL`,
      [leaveTypeId],
    )
    for (const tier of tiers) {
      await tx.query(
        `INSERT INTO leave_tier
           (leave_type_id, legal_entity_id, sequence, from_day, to_day, pay_percentage,
            condition_kind, condition_evidence_required)
         VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8)`,
        [
          leaveTypeId,
          legalEntityId,
          tier.sequence,
          tier.from_day,
          tier.to_day,
          tier.pay_percentage,
          tier.condition_kind,
          tier.condition_evidence_required,
        ],
      )
    }
  }

  async upsertWindow(
    tx: Tx,
    leaveTypeId: string,
    legalEntityId: string,
    windowKind: string,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO leave_accrual_window (leave_type_id, legal_entity_id, window_kind)
       VALUES ($1, $2, $3)
       ON CONFLICT (leave_type_id) DO UPDATE SET window_kind = EXCLUDED.window_kind`,
      [leaveTypeId, legalEntityId, windowKind],
    )
  }
}

/** The 422 A-7 renders inline: the condition and the days its schedule fails to cover. */
function contiguityError(
  findings: ReturnType<typeof leaveTierContiguityFindings>,
  nameAr: string,
): DomainError {
  const first = findings[0]!
  const errors: LeaveContiguityError[] = findings.map((finding) => ({
    condition_kind: finding.condition_kind,
    gap_from_day: finding.gap_from_day,
    gap_to_day: finding.gap_to_day,
    message_ar: `شرائح «${nameAr}» غير متصلة داخل الشرط «${leaveConditionLabelAr(finding.condition_kind)}»`,
    message_en: `leave tiers of ${nameAr} are not contiguous within condition ${finding.condition_kind}`,
  }))
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: `شرائح الإجازة «${nameAr}» غير متصلة — يوجد شرط لا تغطي شرائحه أيامه كاملة`,
    messageEn: `leave tiers of ${nameAr} are not contiguous: ${findings
      .map((f) => `${f.condition_kind} days ${f.gap_from_day}–${f.gap_to_day}`)
      .join('; ')}`,
    details: {
      condition_kind: first.condition_kind,
      gap_from_day: first.gap_from_day,
      gap_to_day: first.gap_to_day,
      errors,
      fields: findings.map((finding) => ({
        path: `tiers.${finding.condition_kind}`,
        code: 'not_contiguous',
        message_en: `gap or overlap at days ${finding.gap_from_day}–${finding.gap_to_day}`,
        message_ar: 'فجوة أو تداخل في الشرائح',
      })),
    },
  })
}

function assertContiguous(tiers: readonly LeaveTierLike[], nameAr: string): void {
  if (tiers.length === 0) throw missingLeaveTierScheduleError(nameAr)
  const findings = leaveTierContiguityFindings(tiers)
  if (findings.length > 0) throw contiguityError(findings, nameAr)
}

async function readTypeTx(tx: Tx, id: string, legalEntityId: string | undefined): Promise<LeaveTypeDbRow> {
  const { rows } = await tx.query<LeaveTypeDbRow>(
    `SELECT ${TYPE_COLUMNS} FROM leave_type lt
      WHERE lt.id = $1 AND lt.archived_at IS NULL
        AND ($2::text IS NULL OR lt.legal_entity_id = $2)`,
    [id, legalEntityId ?? null],
  )
  const row = rows[0]
  if (!row) throw missingRow('leave type', id)
  return row
}

async function readTiersTx(tx: Tx, leaveTypeId: string): Promise<LeaveTierRow[]> {
  const { rows } = await tx.query<LeaveTierDbRow>(
    `SELECT leave_type_id, legal_entity_id, sequence, from_day, to_day,
            pay_percentage::text AS pay_percentage, condition_kind,
            condition_evidence_required
       FROM leave_tier
      WHERE leave_type_id = $1 AND archived_at IS NULL
      ORDER BY sequence`,
    [leaveTypeId],
  )
  return rows.map(mapLeaveTierRow)
}

async function windowKindOf(tx: Tx, leaveTypeId: string): Promise<LeaveTypeResponse['window_kind']> {
  const { rows } = await tx.query<{ window_kind: LeaveTypeResponse['window_kind'] }>(
    'SELECT window_kind FROM leave_accrual_window WHERE leave_type_id = $1',
    [leaveTypeId],
  )
  return rows[0]?.window_kind ?? 'per_contract_year'
}

async function responseOf(tx: Tx, row: LeaveTypeDbRow): Promise<LeaveTypeResponse> {
  return {
    leave_type: mapLeaveTypeRow(row),
    tiers: await readTiersTx(tx, row.id),
    window_kind: await windowKindOf(tx, row.id),
    contiguity_errors: [],
  }
}

async function insertType(
  tx: Tx,
  id: string,
  entityId: string | undefined,
  input: CreateLeaveTypeInput,
): Promise<void> {
  await tx.query(
    `INSERT INTO leave_type
       (id, legal_entity_id, kind, name_ar, annual_entitlement_days, accrual_rule, carries_over,
        expires_with_contract_year, balance_cap_days, requires_document, direct_grant,
        counts_toward_rest_week)
     VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, $5::numeric, $6, $7, $8,
             $9::numeric, $10, $11, $12)`,
    [
      id,
      entityId ?? null,
      input.kind,
      input.name_ar,
      input.annual_entitlement_days,
      input.accrual_rule,
      input.carries_over,
      input.expires_with_contract_year,
      input.balance_cap_days,
      input.requires_document,
      input.direct_grant,
      input.counts_toward_rest_week,
    ],
  )
}

async function updateType(tx: Tx, id: string, input: UpdateLeaveTypeInput): Promise<void> {
  await tx.query(
    `UPDATE leave_type
        SET name_ar = $2, annual_entitlement_days = $3::numeric, accrual_rule = $4,
            carries_over = $5, expires_with_contract_year = $6, balance_cap_days = $7::numeric,
            requires_document = $8, direct_grant = $9, counts_toward_rest_week = $10
      WHERE id = $1`,
    [
      id,
      input.name_ar,
      input.annual_entitlement_days,
      input.accrual_rule,
      input.carries_over,
      input.expires_with_contract_year,
      input.balance_cap_days,
      input.requires_document,
      input.direct_grant,
      input.counts_toward_rest_week,
    ],
  )
}

export function createLeaveTypeService(): LeaveTypeService {
  const repo = new LeaveTypeRepository()

  return {
    /**
     * P5-FIX-01 — `GET /leave-types/{id}` (PD-94): the type with its live tiers, accrual
     * window and contiguity findings — the same `LeaveTypeResponse` the PUT sibling
     * returns. A foreign-entity id is the same does-not-exist a missing id is (404).
     */
    async get(ctx: ScopeContext, id: string): Promise<LeaveTypeResponse> {
      return await inTransaction(async (tx) => {
        const query = scoped(
          {
            text: `SELECT ${TYPE_COLUMNS} FROM leave_type lt
                    WHERE lt.id = $1 AND lt.archived_at IS NULL`,
            values: [id],
          },
          ctx,
          { legal_entity: 'lt.legal_entity_id' },
        )
        const { rows } = await tx.query<LeaveTypeDbRow>(query.text, query.values)
        const row = rows[0]
        if (!row) throw missingRow('leave type', id)
        return await responseOf(tx, row)
      })
    },

    async list(ctx: ScopeContext, query: LeaveTypesQuery): Promise<LeaveTypesResponse> {
      const scopedQuery = scoped(
        {
          text: `SELECT ${TYPE_COLUMNS} FROM leave_type lt
                  WHERE lt.archived_at IS NULL`,
          values: [],
        },
        ctx,
        LEAVE_SCOPE_COLUMNS,
      )
      const result = await pagedList<LeaveTypesResponse['rows'][number], Record<string, never>>(appPool(), {
        select: 'leave_types.*',
        from: '(' + scopedQuery.text + ') AS leave_types',
        values: scopedQuery.values,
        orderBy: ['name_ar ASC', 'id ASC'],
        mapRow: (raw) => mapLeaveTypeRow(raw as LeaveTypeDbRow),
        mapTotals: () => ({}),
        page: pageOf(query),
      })
      return result
    },

    async create(input: CreateLeaveTypeInput, ctx: WriteContext): Promise<LeaveTypeResponse> {
      assertContiguous(input.tiers, input.name_ar)
      const entityId = (ctx as { legalEntityId?: string }).legalEntityId
      try {
        return await inTransaction(async (tx) => {
          const id = ulid()
          await repo.audited({ ...ctx, action: 'create', entityId: id }, async (inner) => {
            await insertType(inner, id, entityId, input)
            return { id } as Record<string, unknown>
          })
          await repo.replaceTiers(tx, id, entityId ?? (await defaultEntityId(tx)), input.tiers)
          await repo.upsertWindow(tx, id, entityId ?? (await defaultEntityId(tx)), input.window_kind)
          return await responseOf(tx, await readTypeTx(tx, id, entityId))
        })
      } catch (error) {
        const conflict = leaveTypeConflict(error, input.name_ar)
        if (conflict) throw conflict
        throw error
      }
    },

    async update(id: string, input: UpdateLeaveTypeInput, ctx: WriteContext): Promise<LeaveTypeResponse> {
      assertContiguous(input.tiers, input.name_ar)
      const entityId = (ctx as { legalEntityId?: string }).legalEntityId
      try {
        return await inTransaction(async (tx) => {
          const before = await readTypeTx(tx, id, entityId)
          await repo.audited(
            { ...ctx, action: 'update', entityId: id, before: before as unknown as Record<string, unknown> },
            async (inner) => {
              await updateType(inner, id, input)
              return { id } as Record<string, unknown>
            },
          )
          const ownedBy = before.legal_entity_id
          await repo.replaceTiers(tx, id, ownedBy, input.tiers)
          await repo.upsertWindow(tx, id, ownedBy, input.window_kind)
          return await responseOf(tx, await readTypeTx(tx, id, entityId))
        })
      } catch (error) {
        const conflict = leaveTypeConflict(error, input.name_ar)
        if (conflict) throw conflict
        throw error
      }
    },
  }
}

async function defaultEntityId(tx: Tx): Promise<string> {
  const { rows } = await tx.query<{ id: string }>('SELECT default_legal_entity_id() AS id')
  return rows[0]?.id ?? ''
}
