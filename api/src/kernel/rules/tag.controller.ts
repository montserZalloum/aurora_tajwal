import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  closeTagMembershipSchema,
  createTagMembershipSchema,
  createTagSchema,
  updateTagSystemKindSchema,
  tagListQuerySchema,
  tagMemberListQuerySchema,
  type CloseTagMembershipInput,
  type CreateTagInput,
  type CreateTagMembershipInput,
  type UpdateTagSystemKindInput,
  type TagListTotals,
  type ResolutionTrace,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { pagedList, pageOf, type ListResponse } from '../../platform/http/pagination.js'
import { RequirePermission } from '../../platform/http/permission.guard.js'
import { requestScope } from '../../platform/http/session.guard.js'
import { today } from '../../platform/time.js'
import { zodBody } from '../../platform/http/validation.pipe.js'
import { createAuditWriter } from '../audit/index.js'
import { createTraceStore } from './index.js'

/**
 * `GET /api/tags` and `GET /api/tags/{id}/members?as_of=` (spec §4). The tag catalogue —
 * targeting attributes third meeting §5.4 asks for («دائم», «يوجد بصمه») — and the dated
 * membership behind it — and, since P1-FIX-23, the WRITES A-16 makes: `POST /tags`,
 * `POST /tags/{id}/members` and `PATCH /tags/{id}/members/{memberId}`.
 *
 * Those three were called by `app/src/api/tags.ts` and served by nothing. A-16 shipped
 * wired in phase 0 with `a16.spec.tsx` green, because that spec stubs `fetch` — so the
 * screen posted a membership to a route that answered 404 and the whole build agreed it
 * worked. Found by `gates/p1/wired-routes-exist.spec.ts`, which reads the paths the client
 * modules call and matches them against the real router; it found these four (with
 * `GET /traces/{id}`) in the same pass that found the entire lookups surface.
 *
 * A membership is CLOSED, never deleted (INV-10): `PATCH` sets `valid_to`, which is what
 * makes «متى توقّف هذا الرجل عن كونه «يوجد بصمة»؟» answerable at all, and what lets a rule
 * that targets the tag resolve a closed month the way it resolved then (AD-2).
 */
type TagRow = {
  id: string
  name_ar: string
  description: string | null
  applies_to: string[]
  created_at: Date
  retired_at: Date | null
  system_kind: string | null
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
  granted_by: string
  reason: string | null
}

@Controller('tags')
export class TagController {
  @RequirePermission('tags.tag.read')
  @Get()
  async list(@Query() query: Record<string, string>): Promise<ListResponse<TagRow>> {
    const parsed = zodBody(tagListQuerySchema).transform(query, { type: 'query' })
    return pagedList<TagRow, TagListTotals>(appPool(), {
      select: `t.id, t.name_ar, t.description, t.applies_to, t.created_at, t.retired_at, t.system_kind`,
      from: 'tag t',
      orderBy: ['name_ar ASC', 'id ASC'],
      aggregates: {
        contract_tag_count: "count(*) FILTER (WHERE 'contract' = ANY(applies_to))::int",
        person_tag_count: "count(*) FILTER (WHERE 'person' = ANY(applies_to))::int",
      },
      mapTotals: (raw) => ({
        contract_tag_count: Number(raw['contract_tag_count'] ?? 0),
        person_tag_count: Number(raw['person_tag_count'] ?? 0),
      }),
      page: pageOf(parsed),
    })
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
    const parsed = zodBody(tagMemberListQuerySchema).transform(query, { type: 'query' })
    const asOf = parsed.as_of ?? today()
    return pagedList<TagMemberRow>(appPool(), {
      select: `tm.id, tm.tag_id, tm.subject_kind, tm.subject_ref,
        tm.valid_from::text AS valid_from, tm.valid_to::text AS valid_to, tm.granted_by, tm.reason`,
      from: 'tag_membership tm',
      where:
        'tm.tag_id = $1 AND tm.valid_from <= $2::date AND (tm.valid_to IS NULL OR $2::date < tm.valid_to)' +
        (parsed.subject_ref ? ' AND tm.subject_ref = $3' : ''),
      values: parsed.subject_ref ? [tagId, asOf, parsed.subject_ref] : [tagId, asOf],
      orderBy: ['subject_kind ASC', 'subject_ref ASC', 'id ASC'],
      page: pageOf(parsed),
    })
  }

  /**
   * `POST /tags` — the catalogue A-16 adds to. `applies_to` is the closed set of subject
   * kinds this tag may hang off, and it is data rather than convention: a tag that applies
   * to a CONTRACT and one that applies to a PERSON answer different questions about عتويل,
   * who is «يوجد بصمة» on one post and not on the other (PD-10, PD-33).
   */
  @RequirePermission('tags.tag.create')
  @Post()
  async create(
    @Body(zodBody(createTagSchema)) body: CreateTagInput,
    @Req() request: HttpRequest,
  ): Promise<TagRow> {
    const ctx = requestScope(request)
    const id = ulid()
    let rows: Array<TagRow & { legal_entity_id: string }>
    try {
      ({ rows } = await appPool().query<TagRow & { legal_entity_id: string }>(
        `INSERT INTO tag (id, name_ar, description, applies_to, system_kind)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name_ar, description, applies_to, created_at, retired_at, system_kind, legal_entity_id`,
        [id, body.name_ar, body.description ?? null, body.applies_to, body.system_kind ?? null],
      ))
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        throw new DomainError({ code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409, messageAr: 'يوجد تاغ بهذا الاسم أو بهذه الجاهزية', messageEn: 'A live tag already uses this name or readiness kind' })
      }
      throw error
    }
    const row = rows[0]
    if (!row) throw new Error('tag insert returned nothing')
    const { legal_entity_id: legalEntityId, ...tag } = row
    await createAuditWriter().write({
      legalEntityId,
      actorId: ctx.principal.userAccountId,
      actorRole: ctx.principal.roles[0] ?? null,
      realm: ctx.principal.realm,
      entityType: 'tag',
      entityId: id,
      action: 'create',
      before: null,
      after: { ...tag },
      reason: null,
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: request.traceId,
    })
    return tag
  }

  @RequirePermission('tags.tag.create')
  @Patch(':id/system-kind')
  async setSystemKind(
    @Param('id') tagId: string,
    @Body(zodBody(updateTagSystemKindSchema)) body: UpdateTagSystemKindInput,
    @Req() request: HttpRequest,
  ): Promise<Pick<TagRow, 'id' | 'system_kind'>> {
    const ctx = requestScope(request)
    const legalEntityId = ctx.principal.legalEntityId
    const before = await appPool().query<{ system_kind: string | null; legal_entity_id: string; applies_to: string[] }>(
      'SELECT system_kind, legal_entity_id, applies_to FROM tag WHERE id = $1 AND legal_entity_id = $2 AND retired_at IS NULL', [tagId, legalEntityId],
    )
    if (!before.rows[0]) throw new NotFoundException('التاغ غير موجود')
    if (body.system_kind !== null && !before.rows[0].applies_to.includes('contract')) {
      throw new DomainError({ code: DOMAIN_ERROR_CODES.ValidationFailed, status: 400, messageAr: 'يجب أن ينطبق التاغ على العقود قبل تحديد جاهزيته', messageEn: 'Readiness tags must apply to contracts' })
    }
    try {
      const { rows } = await appPool().query<Pick<TagRow, 'id' | 'system_kind'>>(
        `UPDATE tag SET system_kind = $2
          WHERE id = $1 AND legal_entity_id = $3 AND retired_at IS NULL
          RETURNING id, system_kind`, [tagId, body.system_kind, legalEntityId],
      )
      const row = rows[0]
      if (!row) throw new NotFoundException('التاغ غير موجود')
      await createAuditWriter().write({
        legalEntityId: before.rows[0].legal_entity_id,
        actorId: ctx.principal.userAccountId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        entityType: 'tag', entityId: tagId, action: 'update',
        before: { system_kind: before.rows[0].system_kind }, after: { system_kind: row.system_kind },
        reason: null, reasonCodeId: null, ip: null, station: null, requestId: request.traceId,
      })
      return row
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        throw new DomainError({ code: DOMAIN_ERROR_CODES.ValidationFailed, status: 409, messageAr: 'يوجد تاغ آخر يحمل هذه الجاهزية', messageEn: 'Another live tag already has this readiness kind' })
      }
      throw error
    }
  }

  /**
   * `POST /tags/{id}/members` — a DATED membership. `tag_membership_no_overlap` refuses a
   * second live row for the same (tag, subject) over an overlapping period, which is what
   * stops «يوجد بصمة» being on one contract twice with two start dates and a rule
   * resolving whichever the planner reached first.
   */
  @RequirePermission('tags.tag_membership.create')
  @Post(':id/members')
  async addMember(
    @Param('id') tagId: string,
    @Body(zodBody(createTagMembershipSchema)) body: CreateTagMembershipInput,
    @Req() request: HttpRequest,
  ): Promise<TagMemberRow> {
    const ctx = requestScope(request)
    const id = ulid()
    const { rows } = await appPool().query<TagMemberRow>(
      `INSERT INTO tag_membership
         (id, tag_id, subject_kind, subject_ref, valid_from, valid_to, granted_by, reason)
       VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, $8)
       RETURNING id, tag_id, subject_kind, subject_ref,
                 valid_from::text AS valid_from, valid_to::text AS valid_to, granted_by, reason`,
      [
        id,
        tagId,
        body.subject_kind,
        body.subject_ref,
        body.valid_from,
        body.valid_to ?? null,
        ctx.principal.userAccountId,
        body.reason ?? null,
      ],
    )
    const row = rows[0]
    if (!row) throw new Error('tag membership insert returned nothing')
    const { rows: tags } = await appPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM tag WHERE id = $1', [row.tag_id],
    )
    if (!tags[0]) throw new Error(`tag ${row.tag_id} does not exist`)
    await createAuditWriter().write({
      legalEntityId: tags[0].legal_entity_id,
      actorId: ctx.principal.userAccountId,
      actorRole: ctx.principal.roles[0] ?? null,
      realm: ctx.principal.realm,
      entityType: 'tag_membership',
      entityId: id,
      action: 'create',
      before: null,
      after: { ...row },
      reason: body.reason ?? null,
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: request.traceId,
    })
    return row
  }

  /**
   * `PATCH /tags/{id}/members/{memberId}` — CLOSING a membership, which is the only way one
   * ends. There is no DELETE grant on any business table (INV-10) and there should not be:
   * a tag a man used to carry is why a rule resolved the way it did in a month that is now
   * closed, and a row that vanished takes the explanation with it.
   */
  @RequirePermission('tags.tag_membership.create')
  @Patch(':id/members/:memberId')
  async closeMember(
    @Param('id') tagId: string,
    @Param('memberId') memberId: string,
    @Body(zodBody(closeTagMembershipSchema)) body: CloseTagMembershipInput,
    @Req() request: HttpRequest,
  ): Promise<TagMemberRow> {
    const ctx = requestScope(request)
    const { rows } = await appPool().query<TagMemberRow>(
      `UPDATE tag_membership
          SET valid_to = $3::date, reason = COALESCE($4, reason)
        WHERE id = $1 AND tag_id = $2
       RETURNING id, tag_id, subject_kind, subject_ref,
                 valid_from::text AS valid_from, valid_to::text AS valid_to, granted_by, reason`,
      [memberId, tagId, body.valid_to, body.reason ?? null],
    )
    const row = rows[0]
    if (!row) throw new NotFoundException(`tag membership ${memberId} does not exist`)
    const { rows: tags } = await appPool().query<{ legal_entity_id: string }>(
      'SELECT legal_entity_id FROM tag WHERE id = $1', [row.tag_id],
    )
    if (!tags[0]) throw new Error(`tag ${row.tag_id} does not exist`)
    await createAuditWriter().write({
      legalEntityId: tags[0].legal_entity_id,
      actorId: ctx.principal.userAccountId,
      actorRole: ctx.principal.roles[0] ?? null,
      realm: ctx.principal.realm,
      entityType: 'tag_membership',
      entityId: memberId,
      action: 'update',
      before: null,
      after: { ...row },
      reason: body.reason ?? null,
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: request.traceId,
    })
    return row
  }
}

/**
 * `GET /traces/{id}` — «لماذا هذا الرقم؟» (PRD §4.5). The one endpoint every money-producing
 * response's `trace_id` points at, and it did not exist either: phase 0 built the trace
 * STORE, partitioned its table, measured its retrieval at 0.3 ms over 100,000 rows, and
 * never put a route in front of it. `app/src/api/rules.ts` has called it since P0-T15.
 */
@Controller('traces')
export class TraceController {
  @RequirePermission('rules.trace.read')
  @Get(':id')
  async get(@Param('id') id: string): Promise<ResolutionTrace> {
    const trace = await createTraceStore().get(id)
    if (!trace) throw new NotFoundException(`resolution trace ${id} does not exist`)
    return trace
  }
}
