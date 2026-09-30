import { Body, Controller, Param, Post, Req } from '@nestjs/common'
import { sliceSchema, type PatternRow, type SliceInput } from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { inTransaction } from '../../platform/db/tx.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { notFoundOn404, writeContextFrom } from './generator-support.js'
import { sliceYearlyPlan } from './index.js'

/**
 * `POST /patterns/{id}/slices` (spec §2.1, §4) — the one `/patterns` route this module
 * owns. `sliceYearlyPlan` is P2-T04's (it shares `generator/yearly-plan.ts`'s upsert
 * shape), so it lives here rather than in `RosteringPatternModule` (P2-T05), which owns
 * every OTHER `/patterns` route; two Nest controllers may share a path prefix as long as
 * no two routes share a method + path, and none of these do.
 *
 * Cuts monthly slices out of a yearly plan (BR-14: "A1 the year" and "A1 the January of
 * that year" are different rows, PD-84) and returns the cut rows — CONVENTIONS §4's "no
 * bulk change without a preview" is satisfied by the response BEING the result, since
 * there is nothing here to preview before writing that the yearly plan's own days did not
 * already settle.
 */
@Controller('patterns')
export class PatternSliceController {
  @RequirePermission('rostering.pattern.write')
  @Post(':id/slices')
  async slices(
    @Param('id') id: string,
    @Body(zodBody(sliceSchema)) body: SliceInput,
    @Req() req: HttpRequest,
  ): Promise<PatternRow[]> {
    const ctx = writeContextFrom(req)
    // One transaction for the slice rows AND their audit event — `sliceYearlyPlan`'s own
    // `inTransaction()` (generator/slices.ts) joins this one ambiently rather than opening
    // its own, so a failure after the write rolls both back together.
    return inTransaction(async (tx) => {
      const slices = await notFoundOn404(() => sliceYearlyPlan({ patternId: id, months: body.months }))
      const { rows: patterns } = await tx.query<{ legal_entity_id: string }>(
        'SELECT legal_entity_id FROM roster_pattern WHERE id = $1', [id],
      )
      if (!patterns[0]) throw new Error(`roster_pattern ${id} does not exist after slicing`)

      await createAuditWriter().write({
        actorId: ctx.actorId,
        legalEntityId: patterns[0].legal_entity_id,
        actorRole: ctx.actorRole,
        realm: ctx.realm,
        entityType: 'roster_pattern',
        entityId: id,
        action: 'create',
        before: null,
        after: { yearly_pattern_id: id, months: body.months, slice_ids: slices.map((slice) => slice.id) },
        reason: ctx.reason ?? null,
        reasonCodeId: null,
        ip: ctx.ip ?? null,
        station: ctx.station ?? null,
        requestId: ctx.requestId,
      })

      return slices
    })
  }
}
