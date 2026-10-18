import { ulid } from 'ulid'
import {
  Dec,
  type DecimalValue,
  type CreateLeaveBalanceOpeningInput,
  type LeaveBalanceOpeningResponse,
  type LeaveBalanceRow,
  type LeaveBalancesQuery,
  type LeaveBalancesResponse,
  type LeaveTypeRow,
} from '@tajwal/contracts'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf } from '../../../platform/http/pagination.js'
import { Repository, type WriteContext } from '../../../platform/db/repository.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import {
  LEAVE_SCOPE_COLUMNS,
  daysText,
  currentContractAnchor,
  insertBalanceOpening,
  isPreviousContractYear,
  mapLeaveBalanceRow,
  mapLeaveTypeRow,
  missingRow,
  projectedAccrualDays,
  type LeaveBalanceDbRow,
  type LeaveTypeDbRow,
} from './leave-support.js'
import type { LeaveBalanceService } from '../index.js'

/**
 * Balances in DAYS (BR-10a, spec §1.4, §2.7; DD-15).
 *
 * The ledger is movements: every row's parts satisfy `available = opening + accrued −
 * taken + adjusted` (0506's `leave_balance_arithmetic`) and the person-type balance is the
 * SUM of the parts as of the query date. A `leave_type` whose `expires_with_contract_year`
 * is true (sick) reads 0 when its anchor's contract year is over; a carry-over type does
 * not.
 *
 * `opening()` NEVER refuses a row: F6's simultaneous 48/24 h grant is a migration EVENT,
 * so the batch is flagged (`mass_grant`) and the row lands (spec §2.7, PD-372). The window
 * is 10 minutes and the count 20 for this phase; phase 8's importer refines both.
 */

/** F6: this phase's mass-grant window and threshold; phase 8's importer refines them. */
export const MASS_GRANT_WINDOW_MINUTES = 10
export const MASS_GRANT_THRESHOLD = 20

type Movement = {
  opening: DecimalValue
  accrued: DecimalValue
  taken: DecimalValue
  unpaidDays: DecimalValue
  adjusted: DecimalValue
  anchor: string
  latestId: string | null
  hasEntitlementMovement: boolean
}

function zeroMovement(): Movement {
  return {
    opening: new Dec(0), accrued: new Dec(0), taken: new Dec(0), unpaidDays: new Dec(0), adjusted: new Dec(0),
    anchor: '', latestId: null, hasEntitlementMovement: false,
  }
}

function balanceRow(
  personId: string,
  type: Pick<LeaveTypeRow, 'id' | 'legal_entity_id'>,
  asOf: string,
  movement: Movement,
): LeaveBalanceRow {
  const available = movement.opening.plus(movement.accrued).minus(movement.taken).plus(movement.adjusted)
  return {
    id: (movement.latestId ?? `projection-${personId}-${type.id}`).slice(0, 64),
    legal_entity_id: type.legal_entity_id,
    person_id: personId,
    leave_type_id: type.id,
    as_of: asOf,
    opening_days: daysText(movement.opening),
    accrued: daysText(movement.accrued),
    taken: daysText(movement.taken),
    unpaid_days: daysText(movement.unpaidDays),
    adjusted: daysText(movement.adjusted),
    available: daysText(available),
    contract_year_anchor: movement.anchor === '' ? asOf : movement.anchor,
    source: movement.latestId ? 'accrual' : 'accrual',
    reason_code_id: null,
    created_at: new Date().toISOString(),
  }
}

class LeaveBalanceRepository extends Repository<Record<string, unknown>> {
  protected readonly table = 'leave_balance'

  /** The audited write seam, public because the service drives the transaction. */
  async audited(
    ctx: WriteContext,
    apply: (tx: Tx) => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    return await this.writeAudited({ ...ctx }, apply)
  }
}

async function assertPersonVisible(
  tx: Tx,
  personId: string,
  legalEntityId: string | undefined,
  scope?: ScopeContext,
): Promise<void> {
  if (scope) {
    const query = scoped(
      { text: 'SELECT id FROM person WHERE id = $1', values: [personId] },
      scope,
      LEAVE_SCOPE_COLUMNS,
    )
    const { rows } = await appPool().query(query.text, query.values)
    if (rows.length === 0) throw missingRow('person', personId)
    return
  }
  const { rows } = await tx.query(
    'SELECT id FROM person WHERE id = $1 AND ($2::text IS NULL OR legal_entity_id = $2)',
    [personId, legalEntityId ?? null],
  )
  if (rows.length === 0) throw missingRow('person', personId)
}

async function loadTypes(tx: Tx, legalEntityId: string | undefined): Promise<LeaveTypeDbRow[]> {
  const { rows } = await tx.query<LeaveTypeDbRow>(
    `SELECT lt.id, lt.legal_entity_id, lt.kind, lt.name_ar,
            lt.annual_entitlement_days::text AS annual_entitlement_days, lt.accrual_rule,
            lt.carries_over, lt.expires_with_contract_year,
            lt.balance_cap_days::text AS balance_cap_days, lt.requires_document, lt.direct_grant,
            lt.counts_toward_rest_week, lt.archived_at, lt.created_at
       FROM leave_type lt
      WHERE lt.archived_at IS NULL AND ($1::text IS NULL OR lt.legal_entity_id = $1)
      ORDER BY lt.name_ar`,
    [legalEntityId ?? null],
  )
  return rows
}

async function loadMovements(
  tx: Tx,
  legalEntityId: string | undefined,
  personId: string,
  typeId: string,
  asOf: string,
): Promise<Movement> {
  const { rows } = await tx.query<{
    opening: string
    accrued: string
    taken: string
    unpaid_days: string
    adjusted: string
    anchor: string | null
    id: string | null
    has_entitlement_movement: boolean | null
  }>(
    `SELECT COALESCE(SUM(opening_days), 0)::text AS opening,
            COALESCE(SUM(accrued), 0)::text AS accrued,
            COALESCE(SUM(taken), 0)::text AS taken,
            COALESCE(SUM(unpaid_days - unpaid_days_reversed), 0)::text AS unpaid_days,
            COALESCE(SUM(adjusted), 0)::text AS adjusted,
            (ARRAY_AGG(lb.contract_year_anchor::text ORDER BY lb.as_of DESC, lb.created_at DESC)
              FILTER (WHERE lb.reverses_leave_balance_id IS NULL AND lb.leave_correction_id IS NULL
                AND NOT EXISTS (
                  SELECT 1 FROM leave_request lr WHERE lr.id = lb.leave_request_id AND lr.status = 'superseded'
                )))[1] AS anchor,
            (ARRAY_AGG(id ORDER BY as_of DESC, created_at DESC))[1] AS id,
            BOOL_OR(source IN ('opening', 'accrual')) AS has_entitlement_movement
       FROM leave_balance lb
      WHERE lb.person_id = $1 AND lb.leave_type_id = $2 AND lb.as_of <= $3::date
        AND ($4::text IS NULL OR lb.legal_entity_id = $4)`,
    [personId, typeId, asOf, legalEntityId ?? null],
  )
  const row = rows[0]
  if (!row?.id) return zeroMovement()
  const anchor = row.anchor ?? await currentContractAnchor(tx, personId, asOf)
  return {
    opening: new Dec(row.opening),
    accrued: new Dec(row.accrued),
    taken: new Dec(row.taken),
    unpaidDays: new Dec(row.unpaid_days),
    adjusted: new Dec(row.adjusted),
    anchor,
    latestId: row.id,
    hasEntitlementMovement: row.has_entitlement_movement ?? false,
  }
}

export function createLeaveBalanceService(): LeaveBalanceService {
  const repo = new LeaveBalanceRepository()

  return {
    async list(ctx: ScopeContext, query: LeaveBalancesQuery): Promise<LeaveBalancesResponse> {
      return await inTransaction(async (tx) => {
        await assertPersonVisible(tx, query.person, undefined, ctx)
        const entityId = ctx.principal.legalEntityId
        const types = await loadTypes(tx, entityId)
        const rows: LeaveBalanceRow[] = []
        for (const type of types) {
          const rowType = mapLeaveTypeRow(type)
          const movement = await loadMovements(tx, entityId, query.person, type.id, query.as_of)
          if (movement.latestId) {
            const lapsed =
              type.expires_with_contract_year && isPreviousContractYear(movement.anchor, query.as_of)
            if (lapsed) {
              rows.push(balanceRow(query.person, rowType, query.as_of, zeroMovement()))
            } else {
              if (!movement.hasEntitlementMovement) {
                const projected = projectedAccrualDays(type, movement.anchor, query.as_of)
                if (projected !== null) movement.accrued = movement.accrued.plus(projected)
              }
              rows.push(balanceRow(query.person, rowType, query.as_of, movement))
            }
            continue
          }
          // No ledger row: project the accrual rule for the current contract year. A
          // direct grant is credited at approval, never projected here.
          const anchor = await currentContractAnchor(tx, query.person, query.as_of)
          const projectedDays = projectedAccrualDays(type, anchor, query.as_of)
          if (projectedDays === null) continue
          const projected = zeroMovement()
          projected.anchor = anchor
          projected.accrued = projectedDays
          rows.push(balanceRow(query.person, rowType, query.as_of, projected))
        }
        const page = pageOf(query)
        return {
          rows: rows.slice(page.offset, page.offset + page.limit),
          total_row_count: rows.length,
          totals: {},
        }
      })
    },

    async opening(
      input: CreateLeaveBalanceOpeningInput,
      ctx: WriteContext,
    ): Promise<LeaveBalanceOpeningResponse> {
      const entityId = (ctx as { legalEntityId?: string }).legalEntityId
      return await inTransaction(async (tx) => {
        await assertPersonVisible(tx, input.person_id, entityId)
        const { rows: typeRows } = await tx.query<LeaveTypeDbRow>(
          `SELECT lt.id, lt.legal_entity_id, lt.kind, lt.name_ar,
                  lt.annual_entitlement_days::text AS annual_entitlement_days, lt.accrual_rule,
                  lt.carries_over, lt.expires_with_contract_year,
                  lt.balance_cap_days::text AS balance_cap_days, lt.requires_document,
                  lt.direct_grant, lt.counts_toward_rest_week, lt.archived_at, lt.created_at
             FROM leave_type lt
            WHERE lt.id = $1 AND lt.archived_at IS NULL
              AND ($2::text IS NULL OR lt.legal_entity_id = $2)`,
          [input.leave_type_id, entityId ?? null],
        )
        const type = typeRows[0]
        if (!type) throw missingRow('leave type', input.leave_type_id)

        const id = ulid()
        const ownedBy = entityId ?? type.legal_entity_id
        await repo.audited({ ...ctx, action: 'create', entityId: id }, async (inner) => {
          await insertBalanceOpening(inner, {
            id,
            legalEntityId: ownedBy,
            personId: input.person_id,
            leaveTypeId: input.leave_type_id,
            asOf: input.as_of,
            openingDays: input.opening_days,
            anchor: input.contract_year_anchor,
            reasonCodeId: input.reason_code_id,
          })
          return { id } as Record<string, unknown>
        })

        const { rows: recent } = await tx.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count
             FROM leave_balance
            WHERE source = 'opening' AND legal_entity_id = $1 AND leave_type_id = $2
              AND as_of = $3::date AND opening_days = $4::numeric
              AND created_at >= now() - ($5::int * INTERVAL '1 minute')`,
          [ownedBy, input.leave_type_id, input.as_of, input.opening_days, MASS_GRANT_WINDOW_MINUTES],
        )
        const count = Number(recent[0]?.count ?? '0')
        const massGrant = count >= MASS_GRANT_THRESHOLD

        const { rows: balanceRows } = await tx.query<LeaveBalanceDbRow>(
          `SELECT id, legal_entity_id, person_id, leave_type_id, as_of,
                  opening_days::text AS opening_days, accrued::text AS accrued,
                  taken::text AS taken, unpaid_days::text AS unpaid_days,
                  adjusted::text AS adjusted, available::text AS available,
                  contract_year_anchor, source, reason_code_id, created_at
             FROM leave_balance WHERE id = $1`,
          [id],
        )
        return {
          row: mapLeaveBalanceRow(balanceRows[0]!),
          mass_grant: massGrant,
          mass_grant_batch: massGrant
            ? {
                count,
                opening_days: input.opening_days,
                leave_type_id: input.leave_type_id,
                as_of: input.as_of,
              }
            : null,
        }
      })
    },
  }
}
