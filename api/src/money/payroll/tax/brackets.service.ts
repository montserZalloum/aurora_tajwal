import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type IncomeTaxBracketRow,
  type PutTaxBracketsInput,
  type TaxBracketsQuery,
  type TaxBracketsResponse,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { scoped, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import { currentTx, inTransaction } from '../../../platform/db/tx.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import { asOf as asOfFragment } from '../../../platform/time.js'
import type { IncomeTaxBracketService } from '../index.js'

/**
 * P5-T12 — the effective-dated `income_tax_bracket` table (spec §1.6, §2.10, §4;
 * DD-5, PD-360).
 *
 * THE TABLE IS THE SOURCE (PD-360). The v1 `income_tax` rule parameter `brackets`
 * is retired: the run reads these rows, not the rule. A save INSERTS a new dated
 * set (never edits one — AD-2) and CLOSES the open-ended predecessor's `valid_to`
 * at the new `valid_from`, so the windows stay half-open and non-overlapping. The
 * `UNIQUE (legal_entity_id, valid_from, sequence)` is the database rail; the
 * service's own check refuses a re-used `valid_from` or a genuinely overlapping
 * window BEFORE the insert names a constraint.
 *
 * `GET` and `PUT` share the permission `payroll.tax.manage`
 * (`api/test/authz/matrix.ts:357,1714`): the matrix has no separate tax-read code,
 * and the bracket table is a small, sensitive, admin-only surface.
 */

const BRACKET_COLUMNS = `
  b.id, b.legal_entity_id,
  to_char(b.valid_from, 'YYYY-MM-DD') AS valid_from,
  to_char(b.valid_to, 'YYYY-MM-DD') AS valid_to,
  b.sequence, b.lower::text AS lower, b.upper::text AS upper, b.rate::text AS rate,
  b.annual_exemption::text AS annual_exemption, b.source, b.confirmed
`

type BracketDbRow = {
  id: string
  legal_entity_id: string
  valid_from: string
  valid_to: string | null
  sequence: number
  lower: string
  upper: string | null
  rate: string
  annual_exemption: string
  source: string
  confirmed: boolean
}

function mapBracketRow(row: BracketDbRow): IncomeTaxBracketRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
    sequence: row.sequence,
    lower: row.lower,
    upper: row.upper,
    rate: row.rate,
    annual_exemption: row.annual_exemption,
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
 * THE CALCULATOR'S READ. Not `scoped()`: the calculator is handed a `WriteContext`,
 * not a `ScopeContext` (the run's person-level pass carries no session), so it
 * resolves the entity from the context when it has one and falls back to the
 * database's default `legal_entity` otherwise — the same `default_legal_entity_id()`
 * seam `operations/classification/person-day.ts:364` uses for the identical reason.
 * The HTTP paths (`asOf`, `list`) scope through `scoped()` and never reach here.
 */
export async function loadIncomeTaxBrackets(
  legalEntityId: string | null,
  asOfDate: string,
): Promise<IncomeTaxBracketRow[]> {
  const { rows } = await (currentTx() ?? appPool()).query<BracketDbRow>(
    `SELECT ${BRACKET_COLUMNS}
       FROM income_tax_bracket b
      WHERE b.legal_entity_id = COALESCE($2, default_legal_entity_id())
        AND ${asOfFragment('b')}
      ORDER BY b.sequence`,
    [asOfDate, legalEntityId],
  )
  return rows.map(mapBracketRow)
}

async function readSetResponse(entityId: string, asOfDate: string): Promise<TaxBracketsResponse> {
  const rows = await loadIncomeTaxBrackets(entityId, asOfDate)
  return {
    rows,
    total_row_count: rows.length,
    confirmed: rows.length > 0 ? rows[0]!.confirmed : false,
    totals: {},
  }
}

/** 422 — a window the service refuses before the UNIQUE/exclusion constraint does. */
function overlapError(reason: string, details: Record<string, unknown>): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'تعارض في نافذة شرائح ضريبة الدخل — لا يجوز تداخل الفترات',
    messageEn: `income-tax bracket window is invalid: ${reason}`,
    details: { reason, ...details },
  })
}

export function createIncomeTaxBracketService(): IncomeTaxBracketService {
  return {
    async asOf(ctx: ScopeContext, asOfDate: string): Promise<IncomeTaxBracketRow[]> {
      const query = scoped(
        {
          // No ORDER BY in the text: `scoped()` appends its predicate at the end (sorted below).
          text: `SELECT ${BRACKET_COLUMNS} FROM income_tax_bracket b
                  WHERE ${asOfFragment('b')}`,
          values: [asOfDate],
        },
        ctx,
        { legal_entity: 'b.legal_entity_id' },
      )
      const { rows } = await appPool().query<BracketDbRow>(query.text, query.values)
      return rows.map(mapBracketRow).toSorted((a, b) => a.sequence - b.sequence)
    },

    async list(ctx: ScopeContext, query: TaxBracketsQuery): Promise<TaxBracketsResponse> {
      const scopedQuery = scoped(
        {
          text: 'SELECT ' + BRACKET_COLUMNS + ' FROM income_tax_bracket b WHERE ' + asOfFragment('b'),
          values: [query.as_of],
        },
        ctx,
        { legal_entity: 'b.legal_entity_id' },
      )
      const result = await pagedList<IncomeTaxBracketRow, { confirmed_value: boolean }>(appPool(), {
        select: 'brackets.*',
        from: '(' + scopedQuery.text + ') AS brackets',
        values: scopedQuery.values,
        orderBy: ['sequence ASC', 'id ASC'],
        aggregates: {
          confirmed_value: '(array_agg(confirmed ORDER BY sequence ASC, id ASC))[1]',
        },
        mapRow: (raw) => mapBracketRow(raw as BracketDbRow),
        mapTotals: (raw) => ({ confirmed_value: Boolean(raw.confirmed_value) }),
        page: pageOf(query),
      })
      return {
        rows: result.rows,
        total_row_count: result.total_row_count,
        confirmed: result.totals.confirmed_value,
        totals: {},
      }
    },

    async put(input: PutTaxBracketsInput, ctx: WriteContext): Promise<TaxBracketsResponse> {
      if (input.valid_to !== null && input.valid_to <= input.valid_from) {
        throw overlapError('valid_to must be after valid_from', {
          valid_from: input.valid_from,
          valid_to: input.valid_to,
        })
      }
      const sequences = new Set(input.brackets.map((bracket) => bracket.sequence))
      if (sequences.size !== input.brackets.length) {
        throw overlapError('two brackets share a sequence', { valid_from: input.valid_from })
      }

      const entityId =
        (ctx as { legalEntityId?: string }).legalEntityId ?? (await defaultEntityId())
      const to = input.valid_to // null = open-ended

      return await inTransaction(async (tx) => {
        const { rows: existing } = await tx.query<{ valid_from: string; valid_to: string | null }>(
          `SELECT DISTINCT to_char(valid_from, 'YYYY-MM-DD') AS valid_from,
                  to_char(valid_to, 'YYYY-MM-DD') AS valid_to
             FROM income_tax_bracket
            WHERE legal_entity_id = $1
            ORDER BY valid_from`,
          [entityId],
        )
        for (const window of existing) {
          const overlaps =
            (to === null || window.valid_from < to) &&
            (window.valid_to === null || window.valid_to > input.valid_from)
          if (!overlaps) continue
          if (window.valid_from === input.valid_from) {
            throw overlapError('a bracket set already starts on this valid_from', {
              valid_from: input.valid_from,
            })
          }
          if (window.valid_from < input.valid_from) {
            // The open-ended predecessor: close it exactly where the new set begins.
            await tx.query(
              `UPDATE income_tax_bracket SET valid_to = $3::date
                WHERE legal_entity_id = $1 AND valid_from = $2::date`,
              [entityId, window.valid_from, input.valid_from],
            )
            continue
          }
          throw overlapError('overlaps an existing set that does not begin before it', {
            existing_valid_from: window.valid_from,
            new_valid_from: input.valid_from,
          })
        }

        for (const bracket of input.brackets) {
          await tx.query(
            `INSERT INTO income_tax_bracket
               (id, legal_entity_id, valid_from, valid_to, sequence, lower, upper, rate,
                annual_exemption, source, confirmed)
             VALUES ($1, $2, $3::date, $4::date, $5, $6::numeric, $7::numeric, $8::numeric,
                     $9::numeric, $10, $11)`,
            [
              ulid(),
              entityId,
              input.valid_from,
              input.valid_to,
              bracket.sequence,
              bracket.lower,
              bracket.upper,
              bracket.rate,
              bracket.annual_exemption,
              input.source,
              input.confirmed,
            ],
          )
        }

        // A dated set is money law for every slip after valid_from: the write is audited
        // with the whole set it created, as every other configuration write is.
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: entityId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'income_tax_bracket',
          entityId: `${entityId}:${input.valid_from}`,
          action: 'create',
          before: null,
          after: {
            legal_entity_id: entityId,
            valid_from: input.valid_from,
            valid_to: input.valid_to,
            source: input.source,
            confirmed: input.confirmed,
            brackets: input.brackets,
          },
          reason: null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })

        return await readSetResponse(entityId, input.valid_from)
      })
    },
  }
}
