import { Body, Controller, Get, NotFoundException, Param, Post, Query, Req } from '@nestjs/common'
import {
  siteProfileCloneSchema,
  siteProfileListQuerySchema,
  type SiteProfileCloneInput,
  type SiteProfileListTotals,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pagedList, pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { siteProfileApply } from './site-profile.apply.js'
import { siteProfileClone, type SiteProfileCloneSource } from './site-profile.clone.js'

/**
 * `GET /api/site-profiles` · `POST /api/site-profiles/{id}/clone` ·
 * `POST /api/site-profiles/{id}/apply` (spec §4, guardrail 4). A profile IS a
 * `rule_set` of `kind = 'site_profile'` (spec §1.4). `PUT /site-profiles/{id}` is
 * still unrouted: nothing needs it, and the profile's edit path in the product is
 * clone-into-a-draft (A-10), which `clone` now provides.
 */
type SiteProfileRow = {
  id: string
  code: string
  name_ar: string
  description: string | null
  rule_set_id: string
  cloned_from_id: string | null
  created_at: Date
}

@Controller('site-profiles')
export class SiteProfileController {
  @RequirePermission('rules.site_profile.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<SiteProfileRow>> {
    const parsed = zodBody(siteProfileListQuerySchema).transform(query, { type: 'query' })
    return pagedList<SiteProfileRow, SiteProfileListTotals>(appPool(), {
      select: `sp.id, sp.code, sp.name_ar, sp.description, sp.rule_set_id,
        sp.cloned_from_id, sp.created_at`,
      from: 'site_profile sp',
      orderBy: ['code ASC', 'id ASC'],
      aggregates: {
        original_count: 'count(*) FILTER (WHERE cloned_from_id IS NULL)::int',
        cloned_count: 'count(*) FILTER (WHERE cloned_from_id IS NOT NULL)::int',
      },
      mapTotals: (raw) => ({
        original_count: Number(raw['original_count'] ?? 0),
        cloned_count: Number(raw['cloned_count'] ?? 0),
      }),
      page: pageOf(parsed),
    })
  }

  /**
   * Guardrail 4's other half (E2E-R02-001): clone a profile the caller can read into a
   * new DRAFT catalogue entry in the caller's OWN legal entity, copying every rule.
   *
   * The source is resolved UNDER the caller's legal entity, so a profile belonging to
   * somebody else's entity is a plain 404 — the same non-disclosure every cross-entity
   * read gets, rather than a 403 that would confirm the id exists.
   */
  @RequirePermission('rules.site_profile.clone')
  @Post(':id/clone')
  async clone(
    @Param('id') id: string,
    @Body(zodBody(siteProfileCloneSchema)) body: SiteProfileCloneInput,
    @Req() request: HttpRequest,
  ): Promise<Record<string, unknown>> {
    const legalEntityId = requestScope(request).principal.legalEntityId
    const { rows } = await appPool().query<{ id: string; code: string; rule_set_id: string }>(
      `SELECT id, code, rule_set_id FROM site_profile
        WHERE id = $1 AND legal_entity_id = $2`,
      [id, legalEntityId],
    )
    const source = rows[0]
    if (!source) throw new NotFoundException(`site profile ${id} does not exist`)

    const catalog: SiteProfileCloneSource = {
      id: source.id,
      code: source.code,
      ruleSetId: source.rule_set_id,
      legalEntityId,
    }
    return await siteProfileClone(catalog, { nameAr: body.name_ar, description: body.description ?? null }, requestScope(request).principal.userAccountId)
  }

  /**
   * Guardrail 4, the endpoint phase 0 deferred because `site` did not exist: applying a
   * profile copies its rules into a SUCCESSOR DRAFT of the active system rule set,
   * retargeted onto this site (PD-32), points the site's `profile_id` at the profile,
   * and stops. It activates nothing — the completeness check, the dry run and the
   * second pair of eyes are the ordinary `/rule-sets/{id}/…` path, and the response
   * hands back the draft id so a screen can walk it.
   *
   * `rules.site_profile.apply` is its own permission, added to the matrix for this route
   * rather than borrowed from `rules.rule_set.fork`: «configure this site from the
   * Phosphate profile» and «open a draft of the system set» are different acts on
   * different screens, and a role that may do one and not the other has to be expressible
   * without a code change. It sits in the AUTHORING half of the §4.4 split and is held by
   * exactly the roles that hold `rules.rule_create` today. Activation stays on its own
   * permission, on its own endpoint, in front of somebody else's eyes.
   *
   * Both the profile and the site are resolved UNDER the caller's legal entity (E2E-R02-001):
   * applying a foreign site is a 404 before anything is written, not a silent draft for
   * somebody else's company.
   */
  @RequirePermission('rules.site_profile.apply')
  @Post(':id/apply')
  async apply(
    @Param('id') id: string,
    @Body() body: { site_id?: string; reason?: string },
    @Req() request: HttpRequest,
  ): Promise<Record<string, unknown>> {
    const scope = requestScope(request)
    const legalEntityId = scope.principal.legalEntityId

    // `{id}` is the CATALOGUE row (spec §4), which is what A-2's profile picker holds;
    // the rules live on the `rule_set` it points at.
    const { rows } = await appPool().query<{ rule_set_id: string }>(
      `SELECT rule_set_id FROM site_profile WHERE id = $1 AND legal_entity_id = $2`,
      [id, legalEntityId],
    )
    const ruleSetId = rows[0]?.rule_set_id
    if (ruleSetId === undefined) throw new NotFoundException(`site profile ${id} does not exist`)

    const requestedSiteId = (body?.site_id ?? '').trim()
    // A blank site_id is a shape error (422), not a missing row (404) — the service
    // owns that refusal, so only a non-empty id is worth a lookup here.
    if (requestedSiteId !== '') {
      const { rows: sites } = await appPool().query<{ id: string }>(
        'SELECT id FROM site WHERE id = $1 AND legal_entity_id = $2',
        [requestedSiteId, legalEntityId],
      )
      if (!sites[0]) throw new NotFoundException(`site ${requestedSiteId} does not exist`)
    }

    const application = await siteProfileApply(
      ruleSetId,
      requestedSiteId,
      scope.principal.userAccountId,
      body?.reason ?? '',
    )
    return {
      rule_set_id: application.ruleSetId,
      site_id: application.siteId,
      retargeted_rule_count: application.retargetedRuleCount,
      trace_id: request.traceId,
    }
  }
}
