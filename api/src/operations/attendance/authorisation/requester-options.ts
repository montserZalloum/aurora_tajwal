import type { OtRequesterOption, OtRequesterOptionsResponse } from '@tajwal/contracts'
import { appPool } from '../../../platform/db/pool.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scopedStaffRequesterAccountQuery } from './authorisation-support.js'

/** The deliberately narrow A-17 picker; no IAM directory fields cross this boundary. */
export async function listOtRequesterOptions(ctx: ScopeContext): Promise<OtRequesterOptionsResponse> {
  const query = scopedStaffRequesterAccountQuery(ctx, {
    select: 'ua.id, ua.display_name',
    activeOnly: true,
    excludeAccountId: ctx.principal.userAccountId,
  })
  const { rows } = await appPool().query<OtRequesterOption>(
    `${query.text} ORDER BY ua.display_name, ua.id`,
    query.values,
  )
  return { rows }
}
