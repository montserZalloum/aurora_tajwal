import { ulid } from 'ulid'
import type {
  CreateAuthorizationRequest,
  ListAuthorizationsQuery,
  OvertimeAuthorizationListResponse,
  OvertimeAuthorizationRow,
} from '@tajwal/contracts'
import type { ObjectStore } from '../../../kernel/identity/onboarding/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { owedBy } from '../not-implemented.js'
import type { OvertimeAuthorizationService } from '../index.js'
import {
  AUTHORIZATION_DOCUMENT_BUCKET,
  AUTHORIZATION_ROW_COLUMNS,
  AUTHORIZATION_ROW_JOINS,
  mapAuthorizationRow,
  scopedByLegalEntity,
  type AuthorisationWriteContext,
  type AuthorizationDocumentUpload,
  type OvertimeAuthorizationRawRow,
} from './authorisation-support.js'

/**
 * `OvertimeAuthorizationService` — spec §2.14 and §4 (P3-T10). Built by
 * `authorisation.factories.ts`'s `createOvertimeAuthorizationService()`, which resolves the
 * `ObjectStore` per call (house rule: never in a constructor or a module provider).
 *
 * `revoke()` and `unauthorised()` are P3-T28/P3-T26's own falsifiers to write first
 * (PD-179 — no route in this wave calls either), so they stay `owedBy(...)` stubs; the
 * interface still declares them because `index.ts` is not this lane's to edit.
 */

const PAGE_SIZE = 50

type SqlQuery = { text: string; values: unknown[] }

function appendClause(query: SqlQuery, clause: string, value: unknown): SqlQuery {
  return {
    text: `${query.text} AND ${clause.replace('$$', `$${query.values.length + 1}`)}`,
    values: [...query.values, value],
  }
}

export function buildOvertimeAuthorizationService(deps: { objects: ObjectStore }): OvertimeAuthorizationService {
  return {
    /**
     * PRD-INV-21 (domain constraints 2-6): the caller (the controller) has already refused a
     * request with no document part (422) and one where `requested_by` equals the session's
     * own account (409, `SegregationOfDuties`) — BEFORE this method is ever called, and before
     * either check touches the database or the object store. What is left here is the ORDER
     * migration 0303 enforces itself: the object lands first, the row second, in ONE
     * transaction (`document.service.ts`'s pattern, never `import.service.ts`'s) — `objects.put()`
     * joins the transaction already open via `inTransaction`'s AsyncLocalStorage, so a rolled-
     * back row leaves an orphan object (accepted asymmetry) and a failed store leaves no row.
     */
    async create(
      request: CreateAuthorizationRequest,
      ctx: AuthorisationWriteContext,
    ): Promise<OvertimeAuthorizationRow> {
      // See `authorisation-support.ts`'s own note on `AuthorizationDocumentUpload`: the
      // exported `CreateAuthorizationRequest.document` type carries no bytes, and this is the
      // one place that reads back what the controller actually attached.
      const document = request.document as AuthorizationDocumentUpload
      const body = request.body
      const id = ulid()
      // P3-FIX-06: bound EXPLICITLY — never the column DEFAULT. The controller always
      // supplies it, resolved from the department `assertCreateReferencesResolve` already
      // proved is in the caller's own scope.
      if (!ctx.legalEntityId) {
        throw new Error('overtime-authorization.service: create() called with no legalEntityId on ctx')
      }
      const legalEntityId = ctx.legalEntityId

      return inTransaction(async (tx) => {
        const stored = await deps.objects.put({
          bucket: AUTHORIZATION_DOCUMENT_BUCKET,
          file: {
            bytes: document.bytes,
            contentType: document.content_type,
            originalName: document.filename || null,
          },
          uploadedBy: ctx.actorId,
        })

        await tx.query(
          `INSERT INTO overtime_authorization
             (id, legal_entity_id, scope_kind, scope_ref, department_id, from_date, to_date,
              hours_ceiling, document_key, reason_code_id, requested_by, authorised_by, note)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8::numeric, $9, $10, $11, $12, $13)`,
          [
            id,
            legalEntityId,
            body.scope_kind,
            body.scope_ref,
            body.department_id,
            body.from_date,
            body.to_date,
            body.hours_ceiling ?? null,
            stored.key,
            body.reason_code_id,
            body.requested_by,
            ctx.actorId,
            body.note ?? null,
          ],
        )

        // Domain constraint 6: `create` returns the SAME projection `list` returns — one
        // shared SELECT (`authorisation-support.ts`), not a second hand-rolled shape.
        const { rows } = await tx.query<OvertimeAuthorizationRawRow>(
          `SELECT ${AUTHORIZATION_ROW_COLUMNS}
             FROM overtime_authorization oa
             ${AUTHORIZATION_ROW_JOINS}
            WHERE oa.id = $1`,
          [id],
        )
        const row = rows[0]
        if (!row) {
          throw new Error(`overtime-authorization.service: no overtime_authorization ${id} after insert`)
        }
        return mapAuthorizationRow(row)
      })
    },

    async revoke(): Promise<OvertimeAuthorizationRow> {
      return owedBy('OvertimeAuthorizationService.revoke', 'P3-T28')
    },

    /**
     * `GET /overtime-authorizations` — the filter is `department`, never `department_id`
     * (spec.md §4's shorthand is stale; `listAuthorizationsQuerySchema` is the contract, PD-159).
     * `?period=` OVERLAPS rather than contains: an authorisation straddling a close belongs on
     * both months' screens.
     */
    async list(ctx: ScopeContext, query: ListAuthorizationsQuery): Promise<OvertimeAuthorizationListResponse> {
      const pool = appPool()

      let base: SqlQuery = { text: 'WHERE 1 = 1', values: [] }
      if (query.department) base = appendClause(base, 'oa.department_id = $$', query.department)
      if (query.site) base = appendClause(base, 'd.site_id = $$', query.site)
      if (query.scope_kind) base = appendClause(base, 'oa.scope_kind = $$', query.scope_kind)
      if (query.scope_ref) base = appendClause(base, 'oa.scope_ref = $$', query.scope_ref)
      if (query.status) base = appendClause(base, 'oa.status = $$', query.status)
      if (query.period) {
        const periodStart = `${query.period}-01`
        base = appendClause(base, `oa.from_date < ($$::date + interval '1 month')`, periodStart)
        base = appendClause(base, 'oa.to_date >= $$::date', periodStart)
      }
      base = scopedByLegalEntity(base, ctx, 'oa.legal_entity_id')

      const fromJoin = `FROM overtime_authorization oa
                        JOIN department d ON d.id = oa.department_id`

      const { rows: totalsRows } = await pool.query<{
        total_row_count: string
        ceiling_hours: string
        uncapped_count: string
        consumed_seconds: string
        authorised_count: string
        revoked_count: string
        expired_count: string
      }>(
        `SELECT count(*)::text AS total_row_count,
                COALESCE(SUM(oa.hours_ceiling), 0)::numeric(10, 2)::text AS ceiling_hours,
                count(*) FILTER (WHERE oa.hours_ceiling IS NULL)::text AS uncapped_count,
                COALESCE(SUM(oa.consumed_seconds), 0)::text AS consumed_seconds,
                count(*) FILTER (WHERE oa.status = 'authorised')::text AS authorised_count,
                count(*) FILTER (WHERE oa.status = 'revoked')::text AS revoked_count,
                count(*) FILTER (WHERE oa.status = 'expired')::text AS expired_count
           ${fromJoin}
           ${base.text}`,
        base.values,
      )
      const totals = totalsRows[0]

      const offset = (Math.max(query.page, 1) - 1) * PAGE_SIZE
      const { rows } = await pool.query<OvertimeAuthorizationRawRow>(
        `SELECT ${AUTHORIZATION_ROW_COLUMNS}
           ${fromJoin}
           ${AUTHORIZATION_ROW_JOINS}
           ${base.text}
           ORDER BY oa.authorised_at DESC, oa.id
           LIMIT $${base.values.length + 1} OFFSET $${base.values.length + 2}`,
        [...base.values, PAGE_SIZE, offset],
      )

      return {
        rows: rows.map(mapAuthorizationRow),
        total_row_count: Number(totals?.total_row_count ?? '0'),
        totals: {
          ceiling_hours: totals?.ceiling_hours ?? '0.00',
          uncapped_count: Number(totals?.uncapped_count ?? '0'),
          consumed: { seconds: Number(totals?.consumed_seconds ?? '0') },
          authorised_count: Number(totals?.authorised_count ?? '0'),
          revoked_count: Number(totals?.revoked_count ?? '0'),
          expired_count: Number(totals?.expired_count ?? '0'),
        },
      }
    },

    async unauthorised() {
      return owedBy('OvertimeAuthorizationService.unauthorised', 'P3-T26')
    },
  }
}
