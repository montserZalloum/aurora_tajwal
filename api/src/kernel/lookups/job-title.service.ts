import { ulid } from 'ulid'
import type { ArchiveLookupInput, CreateGradeInput, CreateJobTitleInput, GradeRow, JobTitleRow, UpdateGradeInput, UpdateJobTitleInput } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import { inTransaction } from '../../platform/db/tx.js'
import { pagedList, type PageWindow } from '../../platform/http/pagination.js'
import type { JobTitleListQuery, JobTitleService } from './index.js'
import { dateOrNull, RowRepository } from './repository.js'
import { DomainError, DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import { isUniqueViolation } from '../org/support.js'
import type { LookupListQuery } from './index.js'

/**
 * `JobTitleService` (`kernel/lookups/index.ts`) — job titles and grades (migration
 * 0102). `headcount` and `grade_count` are computed from LIVE rows every call, never
 * stored, so a title that carried thirty men last winter and none today reads zero
 * (index.ts's own note) and can be archived without an argument.
 *
 * `job_title_grade_rate` — the DEFAULT rate — is `default-rate.service.ts`'s alone;
 * this file never selects from it, which is the boundary
 * `title-rate-not-in-money-path.spec.ts` polices one level up.
 */

const JOB_TITLE_CREATE_COLUMNS = ['name_ar', 'name_en', 'is_billing_title'] as const
const GRADE_CREATE_COLUMNS = ['code', 'name_ar', 'sort_order'] as const

function toJobTitleRow(raw: Record<string, unknown>, headcount: number, gradeCount: number): JobTitleRow {
  return {
    id: raw['id'] as string,
    name_ar: raw['name_ar'] as string,
    name_en: (raw['name_en'] as string | null) ?? null,
    is_billing_title: raw['is_billing_title'] as boolean,
    archived_at: dateOrNull(raw['archived_at']),
    headcount,
    grade_count: gradeCount,
  }
}

function toGradeRow(raw: Record<string, unknown>, headcount: number): GradeRow {
  return {
    id: raw['id'] as string,
    job_title_id: raw['job_title_id'] as string,
    code: raw['code'] as string,
    name_ar: (raw['name_ar'] as string | null) ?? null,
    sort_order: raw['sort_order'] as number,
    archived_at: dateOrNull(raw['archived_at']),
    headcount,
  }
}

/** LIVE contracts only (spec §4): `employment_contract.status = 'active'`. */
async function headcountFor(column: 'job_title_id' | 'grade_id', id: string): Promise<number> {
  const { rows } = await appPool().query<{ count: string }>(
    `SELECT count(*)::text AS count FROM employment_contract WHERE ${column} = $1 AND status = 'active'`,
    [id],
  )
  return Number(rows[0]?.count ?? '0')
}

async function gradeCountFor(jobTitleId: string): Promise<number> {
  const { rows } = await appPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM grade WHERE job_title_id = $1 AND archived_at IS NULL',
    [jobTitleId],
  )
  return Number(rows[0]?.count ?? '0')
}

/**
 * `offset` is how many placeholders the CALLER already owns — `grades()` binds
 * `job_title_id` as `$1` itself, so its own `q` filter (if any) must start at `$2`,
 * never collide with it by both claiming `$1`.
 */
function whereFor(
  query: { includeArchived?: boolean; q?: string },
  extra: string[] = [],
  offset = 0,
  includeGradeCode = false,
): { where: string; values: unknown[] } {
  const conditions = [...extra]
  const values: unknown[] = []
  if (!query.includeArchived) conditions.push('archived_at IS NULL')
  if (query.q) {
    values.push(`%${query.q}%`)
    conditions.push(includeGradeCode
      ? `(code ILIKE $${offset + values.length} OR name_ar ILIKE $${offset + values.length})`
      : `(name_ar ILIKE $${offset + values.length} OR name_en ILIKE $${offset + values.length})`)
  }
  return { where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '', values }
}

export class PgJobTitleService implements JobTitleService {
  async listPage(
    query: JobTitleListQuery,
    page: PageWindow,
  ): Promise<{
    rows: JobTitleRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const extra = query.billingOnly ? ['jt.is_billing_title = true'] : []
    const { where, values } = whereFor(query, extra)
    const response = await pagedList<JobTitleRow>(appPool(), {
      select: `jt.*,
        (SELECT count(*)::int FROM employment_contract ec
          WHERE ec.job_title_id = jt.id AND ec.status = 'active') AS headcount,
        (SELECT count(*)::int FROM grade g
          WHERE g.job_title_id = jt.id AND g.archived_at IS NULL) AS grade_count`,
      from: 'job_title jt',
      where: where
        .replace(/\barchived_at\b/g, 'jt.archived_at')
        .replace(/\bname_ar ILIKE/g, 'jt.name_ar ILIKE')
        .replace(/\bname_en ILIKE/g, 'jt.name_en ILIKE'),
      values,
      orderBy: ['name_ar ASC', 'id ASC'],
      mapRow: (raw) => toJobTitleRow(raw, Number(raw['headcount'] ?? 0), Number(raw['grade_count'] ?? 0)),
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async get(id: string): Promise<JobTitleRow> {
    const { rows } = await appPool().query<Record<string, unknown>>('SELECT * FROM job_title WHERE id = $1', [id])
    const row = rows[0]
    if (!row) throw new Error(`job_title ${id} not found`)
    const [headcount, gradeCount] = await Promise.all([headcountFor('job_title_id', id), gradeCountFor(id)])
    return toJobTitleRow(row, headcount, gradeCount)
  }

  async create(input: CreateJobTitleInput, ctx: WriteContext): Promise<JobTitleRow> {
    const id = ulid()
    return inTransaction(async () => {
      const repo = new RowRepository('job_title')
      try {
        const raw = await repo.insert(id, JOB_TITLE_CREATE_COLUMNS, input, ctx, { created_by: ctx.actorId })
        return toJobTitleRow(raw, 0, 0)
      } catch (error) {
        if (isUniqueViolation(error, 'job_title_name_ar_entity_live_key')) {
          throw jobTitleNameConflict(input.name_ar)
        }
        throw error
      }
    })
  }

  async update(id: string, input: UpdateJobTitleInput, ctx: WriteContext): Promise<JobTitleRow> {
    try { return await inTransaction(async () => {
      const repo = new RowRepository('job_title')
      const raw = await repo.update(id, JOB_TITLE_CREATE_COLUMNS, input, ctx)
      const [headcount, gradeCount] = await Promise.all([headcountFor('job_title_id', id), gradeCountFor(id)])
      return toJobTitleRow(raw, headcount, gradeCount)
    }) } catch (error) {
      if (isUniqueViolation(error, 'job_title_name_ar_entity_live_key')) throw jobTitleNameConflict(input.name_ar)
      throw error
    }
  }

  async archive(id: string, input: ArchiveLookupInput, ctx: WriteContext): Promise<JobTitleRow> {
    return inTransaction(async () => {
      const repo = new RowRepository('job_title')
      const raw = await repo.archive(id, input.reason, ctx)
      const [headcount, gradeCount] = await Promise.all([headcountFor('job_title_id', id), gradeCountFor(id)])
      return toJobTitleRow(raw, headcount, gradeCount)
    })
  }

  async unarchive(id: string, input: ArchiveLookupInput, ctx: WriteContext): Promise<JobTitleRow> {
    const { rows: currentRows } = await appPool().query<{ name_ar: string }>(
      'SELECT name_ar FROM job_title WHERE id = $1',
      [id],
    )
    const currentName = currentRows[0]?.name_ar ?? ''
    return inTransaction(async () => {
      const repo = new RowRepository('job_title')
      let raw: Record<string, unknown>
      try {
        raw = await repo.unarchive(id, input.reason, ctx)
      } catch (error) {
        if (isUniqueViolation(error, 'job_title_name_ar_entity_live_key')) {
          throw jobTitleNameConflict(currentName)
        }
        throw error
      }
      const [headcount, gradeCount] = await Promise.all([headcountFor('job_title_id', id), gradeCountFor(id)])
      return toJobTitleRow(raw, headcount, gradeCount)
    })
  }

  async grades(jobTitleId: string, query: LookupListQuery = {}): Promise<GradeRow[]> {
    const { where, values } = whereFor(query, ['job_title_id = $1'], 1, true)
    const { rows } = await appPool().query<Record<string, unknown>>(
      `SELECT * FROM grade ${where} ORDER BY sort_order, code`,
      [jobTitleId, ...values],
    )
    const results: GradeRow[] = []
    for (const row of rows) {
      results.push(toGradeRow(row, await headcountFor('grade_id', row['id'] as string)))
    }
    return results
  }

  async gradesPage(
    jobTitleId: string,
    query: LookupListQuery,
    page: PageWindow,
  ): Promise<{
    rows: GradeRow[]
    total_row_count: number
    totals: Record<string, never>
  }> {
    const { where, values } = whereFor(query, ['job_title_id = $1'], 1, true)
    const response = await pagedList<GradeRow>(appPool(), {
      select: `g.*,
        (SELECT count(*)::int FROM employment_contract ec
          WHERE ec.grade_id = g.id AND ec.status = 'active') AS headcount`,
      from: 'grade g',
      where: where
        .replace(/\barchived_at\b/g, 'g.archived_at')
        .replace(/\bjob_title_id\b/g, 'g.job_title_id'),
      values: [jobTitleId, ...values],
      orderBy: ['sort_order ASC', 'code ASC', 'id ASC'],
      mapRow: (raw) => toGradeRow(raw, Number(raw['headcount'] ?? 0)),
      page,
    })
    return { rows: response.rows, total_row_count: response.total_row_count, totals: {} }
  }

  async createGrade(jobTitleId: string, input: CreateGradeInput, ctx: WriteContext): Promise<GradeRow> {
    const id = ulid()
    return inTransaction(async () => {
      const repo = new RowRepository('grade')
      const raw = await repo.insert(id, GRADE_CREATE_COLUMNS, input, ctx, { job_title_id: jobTitleId })
      return toGradeRow(raw, 0)
    })
  }

  async updateGrade(gradeId: string, input: UpdateGradeInput, ctx: WriteContext): Promise<GradeRow> {
    return inTransaction(async () => {
      const repo = new RowRepository('grade')
      const raw = await repo.update(gradeId, GRADE_CREATE_COLUMNS.filter((c) => c !== 'code'), input, ctx)
      return toGradeRow(raw, await headcountFor('grade_id', gradeId))
    })
  }

  async archiveGrade(jobTitleId: string, gradeId: string, input: ArchiveLookupInput, ctx: WriteContext): Promise<GradeRow> {
    return inTransaction(async () => {
      await assertGradeUnderTitle(jobTitleId, gradeId)
      const repo = new RowRepository('grade')
      const raw = await repo.archive(gradeId, input.reason, ctx)
      return toGradeRow(raw, await headcountFor('grade_id', gradeId))
    })
  }

  async unarchiveGrade(jobTitleId: string, gradeId: string, input: ArchiveLookupInput, ctx: WriteContext): Promise<GradeRow> {
    return inTransaction(async () => {
      await assertGradeUnderTitle(jobTitleId, gradeId)
      const repo = new RowRepository('grade')
      const raw = await repo.unarchive(gradeId, input.reason, ctx)
      return toGradeRow(raw, await headcountFor('grade_id', gradeId))
    })
  }
}

function jobTitleNameConflict(name: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.LookupNameExists,
    status: 409,
    messageAr: `الاسم «${name}» مستخدم بالفعل`,
    messageEn: `name already exists: ${name}`,
    details: { kind: 'job-titles', name_ar: name },
  })
}

/**
 * The path names the title and the grade; a grade under a different title is not this
 * route's row. Worded «does not exist» so `notFoundOn404` (kernel/org/support.ts) turns
 * it into the 404 it is, rather than the 500 a bare `not found` becomes.
 */
async function assertGradeUnderTitle(jobTitleId: string, gradeId: string): Promise<void> {
  const { rows } = await appPool().query(
    'SELECT 1 FROM grade WHERE id = $1 AND job_title_id = $2',
    [gradeId, jobTitleId],
  )
  if (rows.length === 0) throw new Error(`grade ${gradeId} does not exist under job_title ${jobTitleId}`)
}
