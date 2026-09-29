import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type CloseDepartmentInput,
  type CreateDepartmentInput,
  type DepartmentRow,
  type UpdateDepartmentInput,
} from '@tajwal/contracts'
import { Repository, type WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type { ScopeContext } from '../iam/index.js'
import { today } from '../../platform/time.js'
import type { DepartmentListQuery, DepartmentService } from './index.js'
import { appendOrgEntityScope, findOverlappingDepartment, onlyRow, withOverlapMapped } from './support.js'

/**
 * `department` (PRD §3.2.1, migration 0101). Dated IN PLACE — `opened_on`/`closed_on`
 * — never deleted (INV-10) and never reopened by editing the same row: `close()` sets
 * `closed_on` and keeps it, and a department that comes back is `create()` again under
 * the same `(site_id, code)`, which is exactly what the `department_no_overlap` EXCLUDE
 * is shaped to allow (non-overlapping periods) and refuse (overlapping ones).
 *
 * `headcount` is computed here, never stored (index.ts): live `employment_contract`
 * rows as of the same date the list or the single row was asked about.
 */

/** `asOf` for `headcount`: the caller's own date, or today (§4's "absent means today"). */
function headcountAsOf(explicit?: string): string {
  return explicit ?? today()
}

const HEADCOUNT_SUBQUERY = `(SELECT count(*)::int FROM employment_contract ec
    WHERE ec.department_id = department.id
      AND ec.effective_from <= $%d::date
      AND (ec.effective_to IS NULL OR $%d::date < ec.effective_to)) AS headcount`

function columnsWithHeadcount(placeholder: number): string {
  return `id, legal_entity_id, site_id, code, name_ar, name_en,
    opened_on::text AS opened_on, closed_on::text AS closed_on,
    outside_base_contract, price_list_override_id, cost_centre,
    created_by, created_at::text AS created_at,
    ${HEADCOUNT_SUBQUERY.replaceAll('%d', String(placeholder))}`
}

class DepartmentRepository extends Repository<DepartmentRow> {
  protected readonly table = 'department'

  async create(input: CreateDepartmentInput, ctx: WriteContext): Promise<DepartmentRow> {
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withOverlapMapped(
        'department',
        async () => {
          const id = ulid()
          // A brand-new row has no employment_contract pointing at it yet — any date
          // reads back headcount 0 — so today() (headcountAsOf()'s default) is as good
          // a reference as `opened_on`, and does not read as a future-dated headcount
          // when `opened_on` happens to be later than today.
          const asOf = headcountAsOf()
          const { rows } = await tx.query<DepartmentRow>(
            `INSERT INTO department
               (id, legal_entity_id, site_id, code, name_ar, name_en, opened_on, outside_base_contract,
                price_list_override_id, cost_centre, created_by)
             SELECT $1, s.legal_entity_id, $2, $3, $4, $5, $6::date, $7, $8, $9, $10
               FROM site s WHERE s.id = $2 AND s.legal_entity_id = COALESCE($12::text, default_legal_entity_id())
             RETURNING ${columnsWithHeadcount(11)}`,
            [
              id,
              input.site_id,
              input.code,
              input.name_ar,
              input.name_en,
              input.opened_on,
              input.outside_base_contract,
              input.price_list_override_id,
              input.cost_centre,
              ctx.actorId,
              asOf,
              ctx.legalEntityId ?? null,
            ],
          )
          return onlyRow(rows, 'department', id)
        },
        () =>
          findOverlappingDepartment({
            siteId: input.site_id,
            code: input.code,
            openedOn: input.opened_on,
            closedOn: null,
          }),
      ),
    )
  }

  async update(
    id: string,
    input: UpdateDepartmentInput,
    ctx: WriteContext,
    before: DepartmentRow,
  ): Promise<DepartmentRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) =>
      withOverlapMapped(
        'department',
        async () => {
          const asOf = headcountAsOf()
          const { rows } = await tx.query<DepartmentRow>(
            `UPDATE department
                SET site_id = $2, code = $3, name_ar = $4, name_en = $5, opened_on = $6::date,
                    outside_base_contract = $7, price_list_override_id = $8, cost_centre = $9
              WHERE id = $1 AND legal_entity_id = COALESCE($11::text, default_legal_entity_id())
                AND EXISTS (SELECT 1 FROM site s WHERE s.id = $2 AND s.legal_entity_id = department.legal_entity_id)
              RETURNING ${columnsWithHeadcount(10)}`,
            [
              id,
              input.site_id,
              input.code,
              input.name_ar,
              input.name_en,
              input.opened_on,
              input.outside_base_contract,
              input.price_list_override_id,
              input.cost_centre,
              asOf,
              ctx.legalEntityId ?? null,
            ],
          )
          return onlyRow(rows, 'department', id)
        },
        () =>
          findOverlappingDepartment({
            siteId: input.site_id,
            code: input.code,
            openedOn: input.opened_on,
            closedOn: before.closed_on,
            excludeId: id,
          }),
      ),
    )
  }

  /**
   * Sets `closed_on` and RETURNS THE ROW — nothing deleted, nothing that pointed at the
   * department stops resolving (`org-crud-dated.spec.ts`'s leading assertion).
   */
  async close(id: string, input: CloseDepartmentInput, ctx: WriteContext, before: DepartmentRow): Promise<DepartmentRow> {
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) => {
      const asOf = headcountAsOf()
      const { rows } = await tx.query<DepartmentRow>(
        `UPDATE department SET closed_on = $2::date WHERE id = $1 AND legal_entity_id = COALESCE($4::text, default_legal_entity_id()) RETURNING ${columnsWithHeadcount(3)}`,
        [id, input.closed_on, asOf, ctx.legalEntityId ?? null],
      )
      return onlyRow(rows, 'department', id)
    })
  }
}

export class PgDepartmentService implements DepartmentService {
  private readonly repo = new DepartmentRepository()

  async listPage(
    query: DepartmentListQuery,
    page: PageWindow,
    scope?: ScopeContext,
  ): Promise<{
    rows: DepartmentRow[]
    total_row_count: number
    totals: { outside_base_contract_count: number }
  }> {
    const asOf = headcountAsOf(query.asOf)
    const asOfIdx = query.siteId ? 2 : 1
    const values: unknown[] = query.siteId ? [query.siteId, asOf] : [asOf]
    const conditions: string[] = []
    if (query.siteId) conditions.push('site_id = $1')
    if (!query.includeClosed) {
      conditions.push(
        `opened_on <= $${asOfIdx}::date AND (closed_on IS NULL OR $${asOfIdx}::date < closed_on)`,
      )
    }
    appendOrgEntityScope(conditions, values, scope, 'legal_entity_id')
    const response = await pagedList<DepartmentRow, { outside_base_contract_count: number }>(appPool(), {
      select: columnsWithHeadcount(asOfIdx),
      from: 'department',
      where: conditions.join(' AND '),
      values,
      orderBy: ['code ASC', 'opened_on ASC', 'id ASC'],
      aggregates: {
        outside_base_contract_count:
          'count(*) FILTER (WHERE outside_base_contract IS TRUE)::int',
      },
      mapTotals: (raw) => ({ outside_base_contract_count: Number(raw['outside_base_contract_count'] ?? 0) }),
      page,
    })
    return response
  }

  async get(id: string, scope?: ScopeContext): Promise<DepartmentRow> {
    const asOf = headcountAsOf()
    const values: unknown[] = [id, asOf]
    const conditions = ['id = $1']
    appendOrgEntityScope(conditions, values, scope, 'legal_entity_id')
    const { rows } = await appPool().query<DepartmentRow>(
      `SELECT ${columnsWithHeadcount(2)} FROM department WHERE ${conditions.join(' AND ')}`,
      values,
    )
    return onlyRow(rows, 'department', id)
  }

  async create(input: CreateDepartmentInput, ctx: WriteContext): Promise<DepartmentRow> {
    return inTransaction(() => this.repo.create(input, ctx))
  }

  async update(id: string, input: UpdateDepartmentInput, ctx: WriteContext): Promise<DepartmentRow> {
    const before = await this.get(id)
    if (ctx.legalEntityId && before.legal_entity_id !== ctx.legalEntityId) throw new Error(`department ${id} does not exist`)
    return inTransaction(() => this.repo.update(id, input, ctx, before))
  }

  async close(id: string, input: CloseDepartmentInput, ctx: WriteContext): Promise<DepartmentRow> {
    if (!input.reason || input.reason.trim().length === 0) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ReasonRequired,
        status: 422,
        messageAr: 'سبب إغلاق القسم إلزامي (§5.8)',
        messageEn: `closing department ${id} is sensitive (§5.8) and requires a reason`,
        details: { department_id: id },
      })
    }
    const before = await this.get(id)
    if (ctx.legalEntityId && before.legal_entity_id !== ctx.legalEntityId) throw new Error(`department ${id} does not exist`)
    if (before.closed_on !== null) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.DatedRowStarted,
        status: 409,
        messageAr: `القسم «${before.name_ar}» مغلق بالفعل منذ ${before.closed_on}`,
        messageEn: `department "${before.name_ar}" (reference ${id}) is already closed ` +
          `(closed_on ${before.closed_on})`,
        details: { department_id: id, closed_on: before.closed_on },
      })
    }
    return inTransaction(() => this.repo.close(id, input, { ...ctx, reason: input.reason }, before))
  }
}
