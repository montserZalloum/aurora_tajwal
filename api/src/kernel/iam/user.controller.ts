import { Controller, Get, Query } from '@nestjs/common'
import { appPool } from '../../platform/db/pool.js'
import { pageOf, stringParam, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'

/**
 * `GET /api/users?realm=` (spec §4): "read-only in P0" — invitation and role
 * assignment are A-13, phase 1. Never selects `password_hash`,
 * `failed_login_count` or `locked_until`: those are login-protocol internals
 * (PD-27), not directory fields, and no role's `field_visibility` row is meant
 * to be the thing standing between a client and an account's credential state.
 */
type UserAccountRow = {
  id: string
  realm: string
  login: string
  display_name: string
  status: string
  created_at: Date
}

@Controller('users')
export class UserController {
  @RequirePermission('iam.user_account.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<UserAccountRow>> {
    const { limit, offset } = pageOf(query)
    const realm = stringParam(query, 'realm')
    const where = realm ? 'WHERE realm = $1' : ''
    const values = realm ? [realm] : []

    const [{ rows: countRows }, { rows }] = await Promise.all([
      appPool().query<{ count: string }>(`SELECT count(*)::text AS count FROM user_account ${where}`, values),
      appPool().query<UserAccountRow>(
        `SELECT id, realm, login, display_name, status, created_at
           FROM user_account ${where}
          ORDER BY created_at DESC, id
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
    ])

    return { rows, total_row_count: Number(countRows[0]?.count ?? 0), totals: {} }
  }
}
