import { Controller, Get, Param, Query } from '@nestjs/common'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { today } from '../../platform/time.js'

/**
 * `GET /api/tags` and `GET /api/tags/{id}/members?as_of=` (spec §4). The tag catalogue —
 * targeting attributes third meeting §5.4 asks for («دائم», «يوجد بصمه») — and the dated
 * membership behind it. Writing a membership (`POST /tags/{id}/members`) is still the
 * task that wires A-16.
 */
type TagRow = {
  id: string
  code: string
  name_ar: string
  description: string | null
  applies_to: string[]
  created_at: Date
  retired_at: Date | null
}

/**
 * One dated membership. `subject_kind` is part of the row rather than implied by the
 * endpoint because a tag may hang off a CONTRACT and off a person at once: عتويل is «يوجد
 * بصمة» on one post and not on the other (PD-10, PD-33), and
 * `employment_contract.tags[]` was deliberately never created, so this table is the only
 * store there is.
 */
type TagMemberRow = {
  id: string
  tag_id: string
  subject_kind: string
  subject_ref: string
  valid_from: string
  valid_to: string | null
}

@Controller('tags')
export class TagController {
  @RequirePermission('tags.tag.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<TagRow>> {
    const { limit, offset } = pageOf(query)
    const [{ rows: countRows }, { rows }] = await Promise.all([
      appPool().query<{ count: string }>('SELECT count(*)::text AS count FROM tag'),
      appPool().query<TagRow>(
        `SELECT id, code, name_ar, description, applies_to, created_at, retired_at
           FROM tag
          ORDER BY code
          LIMIT $1 OFFSET $2`,
        [limit, offset],
      ),
    ])
    return { rows, total_row_count: Number(countRows[0]?.count ?? 0), totals: {} }
  }

  /**
   * A-16's membership list, live on `as_of` (default today). Half-open `[from, to)` like
   * every other validity range here, so a membership that ended on the date is not a
   * member on it.
   *
   * Every subject kind the tag actually carries, contracts included: the gate sentence is
   * that a contract-level tag on ONE of a man's two posts lists that post and not the
   * other, which is the whole reason tags moved to the contract (third meeting §5.4).
   */
  @RequirePermission('tags.tag_membership.read')
  @Get(':id/members')
  async members(
    @Param('id') tagId: string,
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<TagMemberRow>> {
    const { limit, offset } = pageOf(query)
    const asOf = stringParam(query, 'as_of') ?? today()
    const { rows } = await appPool().query<TagMemberRow & { total_row_count: string }>(
      `SELECT tm.id, tm.tag_id, tm.subject_kind, tm.subject_ref,
              tm.valid_from::text AS valid_from, tm.valid_to::text AS valid_to,
              count(*) OVER () AS total_row_count
         FROM tag_membership tm
        WHERE tm.tag_id = $1
          AND tm.valid_from <= $2::date
          AND (tm.valid_to IS NULL OR $2::date < tm.valid_to)
        ORDER BY tm.subject_kind, tm.subject_ref
        LIMIT $3 OFFSET $4`,
      [tagId, asOf, limit, offset],
    )
    return {
      rows: rows.map(({ total_row_count: _count, ...row }) => row),
      total_row_count: rows.length > 0 ? Number(rows[0]?.total_row_count ?? '0') : 0,
      totals: {},
    }
  }
}
