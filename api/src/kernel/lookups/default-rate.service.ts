import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { CreateJobTitleGradeRateInput, JobTitleGradeRateRow } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { createAuditWriter } from '../audit/index.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type { DefaultRateListQuery, DefaultRateService, DefaultRateSuccession } from './index.js'

/**
 * `DefaultRateService` (`kernel/lookups/index.ts`) — `job_title_grade_rate`, migration
 * 0102. DEFAULTS for prefilling a new employment-contract form, and nothing else: the
 * boundary is enforced one level up by `title-rate-not-in-money-path.spec.ts`, which
 * scans `api/src/money/**` and `api/src/operations/**` for any reference to this
 * table or to this service and fails the build on one.
 *
 * A new rate CLOSES the row open on its `valid_from` and opens a successor from it —
 * never an edit in place — mirroring `kernel/org`'s `ContractSuccession`. 0102's
 * exclusion constraint is the backstop; this service refuses the ordinary mistake
 * (a `valid_from` that does not move the boundary forward) with a named code before
 * the database ever sees it.
 */

const COLUMNS = `id, job_title_id, grade_id, valid_from::text AS valid_from,
  valid_to::text AS valid_to, default_pay_rate_kind,
  default_pay_rate::text AS default_pay_rate, default_billing_rate::text AS default_billing_rate`

function mapRate(row: Record<string, unknown>): JobTitleGradeRateRow {
  return {
    id: row['id'] as string,
    job_title_id: row['job_title_id'] as string,
    grade_id: row['grade_id'] as string,
    valid_from: row['valid_from'] as string,
    valid_to: (row['valid_to'] as string | null) ?? null,
    default_pay_rate_kind: row['default_pay_rate_kind'] as JobTitleGradeRateRow['default_pay_rate_kind'],
    default_pay_rate: row['default_pay_rate'] as string,
    default_billing_rate: (row['default_billing_rate'] as string | null) ?? null,
  }
}

export class PgDefaultRateService implements DefaultRateService {
  async list(query: DefaultRateListQuery): Promise<JobTitleGradeRateRow[]> {
    const conditions = ['job_title_id = $1']
    const values: unknown[] = [query.jobTitleId]
    if (query.asOf) {
      values.push(query.asOf)
      conditions.push(`valid_from <= $2::date AND (valid_to IS NULL OR $2::date < valid_to)`)
    }
    const { rows } = await appPool().query<Record<string, unknown>>(
      `SELECT ${COLUMNS} FROM job_title_grade_rate
        WHERE ${conditions.join(' AND ')}
        ORDER BY grade_id, valid_from`,
      values,
    )
    return rows.map(mapRate)
  }

  async listPage(
    query: DefaultRateListQuery,
    page: PageWindow,
  ): Promise<{
    rows: JobTitleGradeRateRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const conditions = ['r.job_title_id = $1']
    const values: unknown[] = [query.jobTitleId]
    if (query.asOf) {
      values.push(query.asOf)
      conditions.push(`r.valid_from <= $2::date AND (r.valid_to IS NULL OR $2::date < r.valid_to)`)
    }
    const response = await pagedList<JobTitleGradeRateRow>(appPool(), {
      select: COLUMNS,
      from: 'job_title_grade_rate r',
      where: conditions.join(' AND '),
      values,
      orderBy: ['grade_id ASC', 'valid_from ASC', 'id ASC'],
      mapRow: (raw) => mapRate(raw),
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async create(
    jobTitleId: string,
    input: CreateJobTitleGradeRateInput,
    ctx: WriteContext,
  ): Promise<DefaultRateSuccession> {
    return inTransaction(async (tx: Tx) => {
      const { rows: openRows } = await tx.query<Record<string, unknown>>(
        `SELECT ${COLUMNS} FROM job_title_grade_rate
          WHERE job_title_id = $1 AND grade_id = $2 AND valid_to IS NULL
          FOR UPDATE`,
        [jobTitleId, input.grade_id],
      )
      const openRow = openRows[0]
      let predecessor: JobTitleGradeRateRow | null = null

      if (openRow) {
        const openFrom = openRow['valid_from'] as string
        if (input.valid_from <= openFrom) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DatedRowStarted,
            status: 409,
            messageAr: 'لا يمكن أن يبدأ السعر الجديد في تاريخ سابق أو مطابق للسعر الحالي',
            messageEn: `a new default rate must start after the current one (${openFrom})`,
            details: { job_title_id: jobTitleId, grade_id: input.grade_id, valid_from: openFrom },
          })
        }
        await tx.query('UPDATE job_title_grade_rate SET valid_to = $2::date WHERE id = $1', [
          openRow['id'],
          input.valid_from,
        ])
        predecessor = mapRate({ ...openRow, valid_to: input.valid_from })
      }

      const id = ulid()
      const { rows } = await tx.query<Record<string, unknown>>(
        `INSERT INTO job_title_grade_rate
           (id, job_title_id, grade_id, valid_from, valid_to, default_pay_rate_kind,
            default_pay_rate, default_billing_rate, created_by)
         VALUES ($1, $2, $3, $4::date, $5::date, $6, $7::numeric, $8::numeric, $9)
         RETURNING ${COLUMNS}`,
        [
          id,
          jobTitleId,
          input.grade_id,
          input.valid_from,
          input.valid_to,
          input.default_pay_rate_kind,
          input.default_pay_rate,
          input.default_billing_rate,
          ctx.actorId,
        ],
      )
      const created = rows[0]
      if (!created) throw new Error('job_title_grade_rate insert returned no row')
      const successor = mapRate(created)

      await createAuditWriter().write({
        actorId: ctx.actorId,
        actorRole: ctx.actorRole,
        realm: ctx.realm,
        entityType: 'job_title_grade_rate',
        entityId: successor.id,
        action: 'create',
        before: predecessor,
        after: successor,
        reason: ctx.reason ?? null,
        reasonCodeId: null,
        ip: ctx.ip ?? null,
        station: ctx.station ?? null,
        requestId: ctx.requestId,
      })

      return { predecessor, successor }
    })
  }

  async prefill(query: {
    jobTitleId: string
    gradeId: string
    on: string
  }): Promise<JobTitleGradeRateRow | undefined> {
    const { rows } = await appPool().query<Record<string, unknown>>(
      `SELECT ${COLUMNS} FROM job_title_grade_rate
        WHERE job_title_id = $1 AND grade_id = $2
          AND valid_from <= $3::date AND (valid_to IS NULL OR $3::date < valid_to)`,
      [query.jobTitleId, query.gradeId, query.on],
    )
    const row = rows[0]
    return row ? mapRate(row) : undefined
  }
}
