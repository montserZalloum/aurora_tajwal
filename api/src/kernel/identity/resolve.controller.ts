import { Body, Controller, HttpCode, Post } from '@nestjs/common'
import {
  resolveIdentitySchema,
  type ResolveIdentityInput,
  type ResolveResult,
} from '@tajwal/contracts'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createIdentityResolver } from './index.js'

/**
 * `POST /api/identity/resolve` (spec §4, PRD §3.5). Phase 3's importer calls it once per
 * punch; this phase ships the route because phase 0's most expensive defect was a fully
 * tested service with no route in front of it — 826 green tests and nobody could log in.
 *
 * The body carries BR-5's `pending_in_entry_date` rather than the resolver querying for
 * it: the pairing state belongs to the importer and does not exist yet (`ResolverDeps`).
 * Absent means no in-punch is pending, in which case the punch's own local date is the
 * entry date — exactly the callback contract, lifted onto the wire.
 *
 * `identity.resolve.run` and not a site permission: resolution reads identifiers and
 * creates nothing (§7-13), but it is the hinge the whole attendance chain hangs on.
 *
 * No `Idempotency-Key`: this endpoint writes nothing. Both quarantines are answers, not
 * records — phase 3's importer is what writes an `unresolved_badge_sighting` (0104's
 * header; `UnresolvedBadgeService` has no `create` on purpose), so a replayed resolve
 * returns the same answer for the same reason a GET does.
 */
@Controller('identity')
export class ResolveController {
  // 200, not Nest's default 201 for a POST: nothing was created. It is a POST because
  // the punch is a body, not because it writes — and a 201 would tell phase 3's importer
  // that a quarantine had left a row behind it, which is the one thing §7-13 forbids.
  @RequirePermission('identity.resolve.run')
  @HttpCode(200)
  @Post('resolve')
  async resolve(
    @Body(zodBody(resolveIdentitySchema)) body: ResolveIdentityInput,
  ): Promise<ResolveResult> {
    const resolver = createIdentityResolver({
      pendingInPunch: async () => body.pending_in_entry_date,
    })
    return resolver.resolve(body.device_serial, body.site_id, body.raw_badge, body.punched_at)
  }
}
