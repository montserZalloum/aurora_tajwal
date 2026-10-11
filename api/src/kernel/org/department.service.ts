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
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type { ScopeContext } from '../iam/index.js'
import { today } from '../../platform/time.js'
import type { DepartmentListQuery, DepartmentService } from './index.js'
import { appendOrgEntityScope, findOverlappingDepartment, onlyRow, withOverlapMapped } from './support.js'

/**
 * `department` (PRD §3.2.1, migration 0101). Dated IN PLACE — `opened_on`/`closed_on`
 * — never deleted (INV-10) and never reopened by editing the same row: `close()` sets
 * `closed_on` and keeps it. A return is an explicit `create()` linked to the closed
 * row's series.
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
  return `id, legal_entity_id, site_id, series_id, name_ar, name_en,
    opened_on::text AS opened_on, closed_on::text AS closed_on,
    outside_base_contract, price_list_override_id, cost_centre,
    created_by, created_at::text AS created_at,
    ${HEADCOUNT_SUBQUERY.replaceAll('%d', String(placeholder))}`
}

class DepartmentRepository extends Repository<DepartmentRow> {
  protected readonly table = 'department'

  async create(input: CreateDepartmentInput, ctx: WriteContext): Promise<DepartmentRow> {
    let seriesId = ''
    let siteId = input.site_id
    return this.writeAudited({ ...ctx, action: 'create' }, async (tx) =>
      withOverlapMapped(
        'department',
        async () => {
          const id = ulid()
          seriesId = id
          if (input.reopens_department_id) {
            const { rows: previousRows } = await tx.query<{
              site_id: string
              series_id: string
              closed_on: string | null
            }>(
              `SELECT site_id, series_id, closed_on::text AS closed_on
                 FROM department
                WHERE id = $1 AND legal_entity_id = COALESCE($2::text, default_legal_entity_id())`,
              [input.reopens_department_id, ctx.legalEntityId ?? null],
            )
            const previous = previousRows[0]
            if (!previous) throw new Error(`department ${input.reopens_department_id} does not exist`)
            if (!previous.closed_on || previous.closed_on > input.opened_on) {
              throw new DomainError({
                code: DOMAIN_ERROR_CODES.DatedRowStarted,
                status: 409,
                messageAr: 'لا يمكن إعادة فتح القسم قبل إغلاقه',
                messageEn: 'a department can only reopen after its previous period has closed',
              })
            }
            if (input.site_id !== previous.site_id) {
              throw new DomainError({
                code: DOMAIN_ERROR_CODES.DatedRowStarted,
                status: 409,
                messageAr: 'لا يمكن إعادة فتح القسم في موقع مختلف عن موقعه السابق',
                messageEn: 'a department can only reopen at its previous site',
              })
            }
            siteId = previous.site_id
            seriesId = previous.series_id
          }
          // A brand-new row has no employment_contract pointing at it yet — any date
          // reads back headcount 0 — so today() (headcountAsOf()'s default) is as good
          // a reference as `opened_on`, and does not read as a future-dated headcount
          // when `opened_on` happens to be later than today.
          const asOf = headcountAsOf()
          const { rows } = await tx.query<DepartmentRow>(
            `INSERT INTO department
               (id, legal_entity_id, site_id, series_id, name_ar, name_en, opened_on, outside_base_contract,
                price_list_override_id, cost_centre, created_by)
             SELECT $1, s.legal_entity_id, $2, $3, $4, $5, $6::date, $7, $8, $9, $10
               FROM site s WHERE s.id = $2 AND s.legal_entity_id = COALESCE($12::text, default_legal_entity_id())
             RETURNING ${columnsWithHeadcount(11)}`,
            [
              id,
              siteId,
              seriesId,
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
            seriesId,
            siteId,
            nameAr: input.name_ar,
            openedOn: input.opened_on,
            closedOn: null,
          }),
        input.name_ar,
      ),
    )
  }

  async update(
    id: string,
    input: UpdateDepartmentInput,
    ctx: WriteContext,
    before: DepartmentRow,
  ): Promise<DepartmentRow> {
    if (input.site_id !== before.site_id) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.DatedRowStarted,
        status: 409,
        messageAr: 'لا يمكن نقل القسم إلى موقع آخر',
        messageEn: 'a department cannot be moved to another site',
      })
    }
    return this.writeAudited({ ...ctx, action: 'update', before }, async (tx) =>
      withOverlapMapped(
        'department',
        async () => {
          const asOf = headcountAsOf()
          const { rows } = await tx.query<DepartmentRow>(
            `UPDATE department
                SET name_ar = $3, name_en = $4, opened_on = $5::date,
                    outside_base_contract = $6, price_list_override_id = $7, cost_centre = $8
              WHERE id = $1 AND site_id = $2 AND legal_entity_id = COALESCE($10::text, default_legal_entity_id())
              RETURNING ${columnsWithHeadcount(9)}`,
            [
              id,
              input.site_id,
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
            seriesId: before.series_id,
            siteId: before.site_id,
            nameAr: input.name_ar,
            openedOn: input.opened_on,
            closedOn: before.closed_on,
            excludeId: id,
          }),
        input.name_ar,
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
      orderBy: ['name_ar ASC', 'opened_on ASC', 'id ASC'],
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
    return inTransaction(async (tx) => {
      await refuseCloseWithDependents(tx, id, before.name_ar, input.closed_on)
      return this.repo.close(id, input, { ...ctx, reason: input.reason }, before)
    })
  }
}

/**
 * PD-626 (QA-163): a department does not close while anything still depends on it, and
 * `closed_on` may not predate records already filed against it. No cascade — the operator
 * ends the contracts / assignments (or moves the attendance) first, then closes.
 *
 * A dependent is anything whose window reaches `closed_on` or beyond (`[from, to)`):
 *  - an `employment_contract` with `effective_to IS NULL OR effective_to > closed_on`
 *    (covers both «live» — open-ended — and «postdates the close»);
 *  - a `pattern_assignment` with `valid_to IS NULL OR valid_to > closed_on`;
 *  - an `attendance_record` with `entry_date >= closed_on`.
 *
 * ## PD-673 R10: THE ATTENDANCE COUNT SHRINKS, AND THAT IS CORRECT
 * After the cut-over an `attendance_record` exists only where attendance HAPPENED, so this
 * count drops by the typed-zero rows that are now day states (R10). The two other dependents
 * are what actually decide the question, and both are untouched by the segment model: a
 * contract or an assignment that reaches the close date still refuses the close, whether or
 * not its days produced records. A department whose only remaining dependent was attendance
 * that no longer exists has nothing left to close around, so allowing the close is the
 * intended answer rather than a hole.
 *
 * What must NOT be inferred from that: attendance is not a dependency test, it is a
 * convenience counter in the message. Deleting a record to unblock a close was never allowed
 * (R2) and still is not; the fix is to end the contracts or the assignments, which the first
 * two counts already enforce. No change is made here.
 */
async function refuseCloseWithDependents(tx: Tx, id: string, nameAr: string, closedOn: string): Promise<void> {
  const { rows } = await tx.query<{ contracts: number; assignments: number; attendance: number }>(
    `SELECT
       (SELECT count(*)::int FROM employment_contract
         WHERE department_id = $1 AND (effective_to IS NULL OR effective_to > $2::date)) AS contracts,
       (SELECT count(*)::int FROM pattern_assignment
         WHERE department_id = $1 AND (valid_to IS NULL OR valid_to > $2::date)) AS assignments,
       (SELECT count(*)::int FROM attendance_record
         WHERE department_id = $1 AND entry_date >= $2::date) AS attendance`,
    [id, closedOn],
  )
  const counts = rows[0] ?? { contracts: 0, assignments: 0, attendance: 0 }
  if (counts.contracts === 0 && counts.assignments === 0 && counts.attendance === 0) return
  const parts: string[] = []
  if (counts.contracts > 0) parts.push(`${counts.contracts} عقد عمل ساري`)
  if (counts.assignments > 0) parts.push(`${counts.assignments} إسناد نمط/روستر فعّال`)
  if (counts.attendance > 0) parts.push(`${counts.attendance} سجل حضور`)
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.DepartmentHasDependents,
    status: 409,
    messageAr:
      `لا يمكن إغلاق القسم «${nameAr}» بتاريخ ${closedOn}: ما زال مرتبطاً به ${parts.join('، ')} ` +
      'في هذا التاريخ أو بعده. أنهِ العقود والإسنادات أو انقلها أولاً، ثم أغلق القسم.',
    messageEn:
      `department ${id} cannot close on ${closedOn}: dependents on or after that date — ` +
      `contracts ${counts.contracts}, assignments ${counts.assignments}, attendance ${counts.attendance}`,
    details: { department_id: id, closed_on: closedOn, ...counts },
  })
}
