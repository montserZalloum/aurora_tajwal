import { Body, Controller, Get, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  LOOKUP_CREATE_SCHEMAS,
  LOOKUP_KINDS,
  LOOKUP_UPDATE_SCHEMAS,
  archiveLookupSchema,
  lookupListQuerySchema,
  type ArchiveLookupInput,
  type LookupKind,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { notFoundOn404, writeContextFrom } from '../org/support.js'
import { createLookupService } from './index.js'

/**
 * `GET|POST /lookups/{kind}` · `GET|PUT /lookups/{kind}/{id}` ·
 * `POST /lookups/{kind}/{id}/archive` — the A-6 catalogue over HTTP (spec §4, FR-EMP-6).
 *
 * THIS DID NOT EXIST UNTIL P1-FIX-22, and `gates/p1/lookups.spec.ts` was green the whole
 * time: it calls `createLookupService()` directly, which is the right thing for a spec
 * about archive semantics and reference blocking, and it means the entire HTTP surface of
 * A-5 and A-6 could be — and was — missing while the module's own gate said the module
 * worked. `LookupsModule` was registered on `AppModule` with an empty `controllers` array.
 * `wired-routes-exist.spec.ts` is what found it, by reading the paths `app/src/api/
 * lookups.ts` calls and matching them against the real router.
 *
 * One controller for six catalogues rather than six controllers, because the six differ
 * only in their Zod schema and their table: `LOOKUP_KINDS` is the closed set of URL
 * segments, `LOOKUP_CREATE_SCHEMAS` / `LOOKUP_UPDATE_SCHEMAS` index the validators by it,
 * and an unknown segment is a 404 rather than a route that half-works. Six copies of this
 * file is six places for the archive rule to be forgotten in one of them.
 */

function assertKind(kind: string): LookupKind {
  if (!(LOOKUP_KINDS as readonly string[]).includes(kind)) {
    throw new NotFoundException(`lookup kind ${kind} does not exist`)
  }
  return kind as LookupKind
}

@Controller('lookups')
export class LookupsController {
  /**
   * `?include_archived=true` widens it. The DEFAULT excludes archived rows and that is the
   * decision, not an omission (PD-43): this list is the set of values a form may still
   * OFFER, and a screen that keeps offering a bank nobody may be paid through is the screen
   * that created the problem archiving exists to solve. `usage_count` rides on every row,
   * because the archive decision is taken by looking at it.
   */
  @RequirePermission('lookups.lookup.read')
  @Get(':kind')
  async list(
    @Param('kind') kind: string,
    @Query() query: Record<string, string>,
  ): Promise<ListResponse<Record<string, unknown>>> {
    const parsed = zodBody(lookupListQuerySchema).transform(query, { type: 'query' })
    const result = await createLookupService().listPage(
      assertKind(kind),
      {
        includeArchived: parsed.include_archived === 'true',
        q: parsed.q,
      },
      pageOf(parsed),
    )
    return result as ListResponse<Record<string, unknown>>
  }

  @RequirePermission('lookups.lookup.read')
  @Get(':kind/:id')
  async get(@Param('kind') kind: string, @Param('id') id: string): Promise<Record<string, unknown>> {
    return (await notFoundOn404(() =>
      createLookupService().get(assertKind(kind), id),
    )) as Record<string, unknown>
  }

  @RequirePermission('lookups.lookup.create')
  @Post(':kind')
  async create(
    @Param('kind') kind: string,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<Record<string, unknown>> {
    const resolved = assertKind(kind)
    // Validated against the schema for THIS kind, resolved after the segment is known —
    // `zodBody` is a pipe and a pipe cannot see a path parameter. A bank without a SWIFT
    // and an allowance type without a `kind` are refused by their own schemas, at the same
    // boundary every other write in the system is refused at.
    const input = zodBody(LOOKUP_CREATE_SCHEMAS[resolved]).transform(body, { type: 'body' })
    return (await createLookupService().create(
      resolved,
      input as never,
      writeContextFrom(request),
    )) as Record<string, unknown>
  }

  @RequirePermission('lookups.lookup.update')
  @Put(':kind/:id')
  async update(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<Record<string, unknown>> {
    const resolved = assertKind(kind)
    const input = zodBody(LOOKUP_UPDATE_SCHEMAS[resolved]).transform(body, { type: 'body' })
    return (await notFoundOn404(() =>
      createLookupService().update(resolved, id, input as never, writeContextFrom(request)),
    )) as Record<string, unknown>
  }

  /** The only way a row leaves a dropdown. Sets `archived_at`, deletes nothing (INV-10). */
  @RequirePermission('lookups.lookup.archive')
  @Post(':kind/:id/archive')
  async archive(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body(zodBody(archiveLookupSchema)) body: ArchiveLookupInput,
    @Req() request: HttpRequest,
  ): Promise<Record<string, unknown>> {
    return (await notFoundOn404(() =>
      createLookupService().archive(
        assertKind(kind),
        id,
        body,
        writeContextFrom(request, body.reason ?? undefined),
      ),
    )) as Record<string, unknown>
  }

  /**
   * The way back from `archive`, under the SAME permission: the authority that may take
   * a value out of the dropdowns may put it back (A-13's `reactivate` states the rule
   * for accounts). Clears `archived_at`; the trail records an `activate`.
   */
  @RequirePermission('lookups.lookup.archive')
  @Post(':kind/:id/unarchive')
  async unarchive(
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body(zodBody(archiveLookupSchema)) body: ArchiveLookupInput,
    @Req() request: HttpRequest,
  ): Promise<Record<string, unknown>> {
    return (await notFoundOn404(() =>
      createLookupService().unarchive(
        assertKind(kind),
        id,
        body,
        writeContextFrom(request, body.reason ?? undefined),
      ),
    )) as Record<string, unknown>
  }
}
