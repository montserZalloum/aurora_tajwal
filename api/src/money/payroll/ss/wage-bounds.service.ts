import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type PutSsWageBoundInput,
  type SsWageBoundRow,
  type SsWageBoundsQuery,
  type SsWageBoundsResponse,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { currentTx, inTransaction } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { asOf as asOfFragment, today } from '../../../platform/time.js'
import type { SsWageBoundService } from '../index.js'

/**
 * P5-T10 — the effective-dated statutory bounds (spec §1.6, §3; BR-9d; tasks.md T10).
 *
 * `ss_wage_bound` carries the ceiling (3,733 for 2026), the floor, and the 7.5 % / 14.25 %
 * rates. `GET` reads the bound governing a date; `PUT` INSERTS a new dated row and closes
 * the open-ended predecessor's `valid_to` at the new `valid_from`, so the windows stay
 * half-open and non-overlapping — the `ss_wage_bound_no_overlap` EXCLUDE is the rail, and
 * the service refuses a re-used `valid_from` before the constraint has to.
 *
 * `GET`/`PUT` share `payroll.ss.manage_bounds` (`api/test/authz/matrix.ts:355,1709`): the
 * table is a small, sensitive, admin-only surface. The handler writes with the whole row
 * in the audit event, as every other configuration write does.
 *
 * `confirmed` rides the row untouched: the statutory figures ship `false` because the
 * source is secondary (requirements §17) and only the owner flips it.
 */

const BOUND_COLUMNS = `
  b.id, b.legal_entity_id,
  to_char(b.valid_from, 'YYYY-MM-DD') AS valid_from,
  to_char(b.valid_to, 'YYYY-MM-DD') AS valid_to,
  b.ceiling::text AS ceiling, b.floor::text AS floor,
  b.employee_rate::text AS employee_rate, b.employer_rate::text AS employer_rate,
  b.source, b.confirmed
`

type BoundDbRow = {
  id: string
  legal_entity_id: string
  valid_from: string
  valid_to: string | null
  ceiling: string
  floor: string | null
  employee_rate: string
  employer_rate: string
  source: string
  confirmed: boolean
}

function mapBoundRow(row: BoundDbRow): SsWageBoundRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
    ceiling: row.ceiling,
    floor: row.floor,
    employee_rate: row.employee_rate,
    employer_rate: row.employer_rate,
    source: row.source,
    confirmed: row.confirmed,
  }
}

async function defaultEntityId(): Promise<string> {
  const { rows } = await (currentTx() ?? appPool()).query<{ id: string }>(
    'SELECT default_legal_entity_id() AS id',
  )
  return rows[0]?.id ?? ''
}

/**
 * THE RUN'S READ. Not `scoped()`: the run's person-level pass carries a `WriteContext`,
 * not a session. The bound as of the month's first day has exactly one answer because of
 * the EXCLUDE — the completeness assertion spec §3 names.
 */
export async function loadSsWageBound(
  entityId: string | null,
  asOfDate: string,
): Promise<SsWageBoundRow | null> {
  const { rows } = await (currentTx() ?? appPool()).query<BoundDbRow>(
    `SELECT ${BOUND_COLUMNS}
       FROM ss_wage_bound b
      WHERE b.legal_entity_id = COALESCE($2, default_legal_entity_id())
        AND ${asOfFragment('b')}
      ORDER BY b.valid_from DESC
      LIMIT 1`,
    [asOfDate, entityId],
  )
  return rows[0] ? mapBoundRow(rows[0]) : null
}

async function readBounds(entityId: string, asOfDate: string): Promise<SsWageBoundsResponse> {
  const bound = await loadSsWageBound(entityId, asOfDate)
  const rows = bound ? [bound] : []
  return { rows, total_row_count: rows.length, totals: {} }
}

function windowError(reason: string, details: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'نافذة حد الضمان غير صالحة — لا يجوز تداخل الفترات',
    messageEn: `ss wage-bound window is invalid: ${reason}`,
    details: { reason, ...details },
  })
}

export function createSsWageBoundService(): SsWageBoundService {
  return {
    async list(ctx: ScopeContext, query: SsWageBoundsQuery): Promise<SsWageBoundsResponse> {
      const date = query.as_of ?? today()
      const scopedQuery = scoped(
        {
          // No ORDER BY in the text: `scoped()` appends its predicate at the end (sorted below).
          text: `SELECT ${BOUND_COLUMNS} FROM ss_wage_bound b
                  WHERE ${asOfFragment('b')}`,
          values: [date],
        },
        ctx,
        { legal_entity: 'b.legal_entity_id' },
      )
      return pagedList<SsWageBoundRow, Record<string, never>>(appPool(), {
        select: 'bounds.*',
        from: '(' + scopedQuery.text + ') AS bounds',
        values: scopedQuery.values,
        orderBy: ['valid_from DESC', 'id ASC'],
        mapRow: (raw) => mapBoundRow(raw as BoundDbRow),
        mapTotals: () => ({}),
        page: pageOf(query),
      })
    },

    async put(input: PutSsWageBoundInput, ctx: WriteContext): Promise<SsWageBoundsResponse> {
      if (input.valid_to !== null && input.valid_to <= input.valid_from) {
        throw windowError('valid_to must be after valid_from', {
          valid_from: input.valid_from,
          valid_to: input.valid_to,
        })
      }
      const entityId = (ctx as { legalEntityId?: string }).legalEntityId ?? (await defaultEntityId())

      return await inTransaction(async (tx) => {
        const { rows: existing } = await tx.query<{ valid_from: string; valid_to: string | null }>(
          `SELECT to_char(valid_from, 'YYYY-MM-DD') AS valid_from,
                  to_char(valid_to, 'YYYY-MM-DD') AS valid_to
             FROM ss_wage_bound
            WHERE legal_entity_id = $1
            ORDER BY valid_from`,
          [entityId],
        )
        for (const window of existing) {
          const overlaps =
            (input.valid_to === null || window.valid_from < input.valid_to) &&
            (window.valid_to === null || window.valid_to > input.valid_from)
          if (!overlaps) continue
          if (window.valid_from === input.valid_from) {
            throw windowError('a bound already starts on this valid_from', {
              valid_from: input.valid_from,
            })
          }
          if (window.valid_from < input.valid_from) {
            await tx.query(
              `UPDATE ss_wage_bound SET valid_to = $3::date
                WHERE legal_entity_id = $1 AND valid_from = $2::date`,
              [entityId, window.valid_from, input.valid_from],
            )
            continue
          }
          throw windowError('overlaps an existing bound that does not begin before it', {
            existing_valid_from: window.valid_from,
            new_valid_from: input.valid_from,
          })
        }

        await tx.query(
          `INSERT INTO ss_wage_bound
             (id, legal_entity_id, valid_from, valid_to, ceiling, floor, employee_rate,
              employer_rate, source, confirmed)
           VALUES ($1, $2, $3::date, $4::date, $5::numeric, $6::numeric, $7::numeric,
                   $8::numeric, $9, $10)`,
          [
            ulid(),
            entityId,
            input.valid_from,
            input.valid_to,
            input.ceiling,
            input.floor,
            input.employee_rate,
            input.employer_rate,
            input.source,
            input.confirmed,
          ],
        )

        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: entityId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'ss_wage_bound',
          entityId: `${entityId}:${input.valid_from}`,
          action: 'create',
          before: null,
          after: {
            legal_entity_id: entityId,
            valid_from: input.valid_from,
            valid_to: input.valid_to,
            ceiling: input.ceiling,
            floor: input.floor,
            employee_rate: input.employee_rate,
            employer_rate: input.employer_rate,
            source: input.source,
            confirmed: input.confirmed,
          },
          reason: null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })

        return await readBounds(entityId, input.valid_from)
      })
    },
  }
}
