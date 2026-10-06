import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type CreateAuthorizationRequest,
  type FieldError,
  type ListAuthorizationsQuery,
  type OvertimeAuthorizationListResponse,
  type OvertimeAuthorizationRow,
  type RevokeAuthorizationInput,
  type UnauthorisedOvertimeListResponse,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { clientFinalAttendanceRecordIds, dailySheetImmutableError } from '../../../kernel/approval/index.js'
import type { ObjectStore } from '../../../kernel/identity/onboarding/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { pageOf, pagedList } from '../../../platform/http/pagination.js'
import type { OvertimeAuthorizationService } from '../index.js'
import { overtimeAuthorisationHooks } from './authorisation-hooks.js'
import {
  AUTHORIZATION_DOCUMENT_BUCKET,
  AUTHORIZATION_ROW_COLUMNS,
  AUTHORIZATION_ROW_JOINS,
  assertAuthorisationPeriodOpen,
  mapAuthorizationRow,
  otReasonFieldError,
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
 * `revoke()` is P3-T28 (PD-343): a status change on an EXISTING row, never a delete
 * (INV-10), in one transaction with its one `audit_event`. `unauthorised()` is the honest
 * phase-3 zero (PD-343): `UnauthorisedOvertimeRow.unauthorised` comes from phase 4's
 * `day_classification.unauthorised_overtime_hours` and its detector, neither of which
 * exists yet — phase 4 replaces the empty reader with the contract's queue/classification
 * join, and nothing here may infer the quantity from `attendance_record` or a ceiling.
 */

type SqlQuery = { text: string; values: unknown[] }

function appendClause(query: SqlQuery, clause: string, value: unknown): SqlQuery {
  return {
    text: `${query.text} AND ${clause.replace('$$', `$${query.values.length + 1}`)}`,
    values: [...query.values, value],
  }
}

async function assertAuthorizationScopeHasNoClientFinalDays(
  tx: import('../../../platform/db/tx.js').Tx,
  input: { legalEntityId: string; scopeKind: string; scopeRef: string; fromDate: string; toDate: string },
): Promise<void> {
  const { rows } = await tx.query<{ id: string; department_id: string; entry_date: string }>(
    `SELECT ar.id, ar.department_id, ar.entry_date::text AS entry_date
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      WHERE ar.legal_entity_id = $1
        AND ar.entry_date BETWEEN $2::date AND $3::date
        AND ar.department_id IS NOT NULL
        AND (
          ($4 = ANY(ARRAY['person_day', 'person_period']::text[]) AND ar.person_id = $5)
          OR ($4 = 'contract_period' AND ar.employment_contract_id = $5)
          OR ($4 = 'department_period' AND ar.department_id = $5)
          OR ($4 = 'work_package' AND ec.work_package_id = $5)
        )
      ORDER BY ar.entry_date, ar.id`,
    [input.legalEntityId, input.fromDate, input.toDate, input.scopeKind, input.scopeRef],
  )
  const finalIds = await clientFinalAttendanceRecordIds(tx, rows.map(({ id }) => id))
  const finalRecord = rows.find((row) => finalIds.has(row.id))
  if (!finalRecord) return
  const { rows: sheetRows } = await tx.query<{ id: string }>(
    `SELECT id FROM daily_sheet
      WHERE legal_entity_id = $1 AND department_id = $2 AND sheet_date = $3::date
      ORDER BY id LIMIT 1`,
    [input.legalEntityId, finalRecord.department_id, finalRecord.entry_date],
  )
  throw dailySheetImmutableError({
    legalEntityId: input.legalEntityId,
    departmentId: finalRecord.department_id,
    date: finalRecord.entry_date,
  }, sheetRows[0]?.id)
}

function overtimeGrantOverlap(standingId: string | null): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.OvertimeGrantOverlap,
    status: 409,
    messageAr: 'يوجد تفويض ساعات إضافية معتمد للفرد أو النطاق خلال فترة متداخلة',
    messageEn: 'an active overtime grant already covers this person or scope during overlapping dates',
    details: { standing_grant_id: standingId },
  })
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
        // R2-010/PD-565: refused up front, before the document lands in the object store —
        // an authorisation dated inside a closed month is a payroll/classification input
        // that would silently never take effect (the classification runner's own
        // periodLock skips it three layers downstream); named here instead.
        await assertAuthorisationPeriodOpen(tx, body.department_id, body.from_date, body.to_date)
        await assertAuthorizationScopeHasNoClientFinalDays(tx, {
          legalEntityId,
          scopeKind: body.scope_kind,
          scopeRef: body.scope_ref,
          fromDate: body.from_date,
          toDate: body.to_date,
        })

        // PD-619: answer the ordinary conflict before storing its document. The exclusion
        // constraint is the race-safe second line for another writer inserting concurrently.
        const { rows: overlaps } = await tx.query<{ id: string }>(
          `SELECT id FROM overtime_authorization
            WHERE legal_entity_id = $1 AND status = 'authorised'
              AND (CASE WHEN scope_kind IN ('person_day', 'person_period') THEN 'person' ELSE scope_kind END)
                = (CASE WHEN $2::text IN ('person_day', 'person_period') THEN 'person' ELSE $2::text END)
              AND scope_ref = $3
              AND daterange(from_date, to_date, '[]') && daterange($4::date, $5::date, '[]')
            ORDER BY id LIMIT 1`,
          [legalEntityId, body.scope_kind, body.scope_ref, body.from_date, body.to_date],
        )
        if (overlaps[0]) throw overtimeGrantOverlap(overlaps[0].id)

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

        // P4-FIX-12c (spec §2.9): a create is a classification trigger. It writes
        // `overtime_authorization` — not one of 0201's enqueue tables — so the refresh queue
        // never sees it; the hook point is declared in `authorisation-hooks.ts` and the
        // classification module registers the consumer at boot. Run on THIS tx, after the
        // row, so the authorisation, its document and every run the consumer opens commit
        // together. `scope` is the real `OtScopeKind`; `triggers.ts` opens one run per month
        // the window spans.
        await overtimeAuthorisationHooks.run({
          tx,
          legalEntityId,
          authorisationId: id,
          change: 'created',
          scope: { kind: body.scope_kind, ref: body.scope_ref },
          fromDate: body.from_date,
          toDate: body.to_date,
          ctx,
        })

        return mapAuthorizationRow(row)
      }).catch((error: unknown) => {
        // PostgreSQL marks the transaction aborted on a GiST exclusion violation; map it
        // outside inTransaction so concurrent losers get the same named 409 as the precheck.
        if (typeof error === 'object' && error !== null && 'code' in error &&
            error.code === '23P01' && 'constraint' in error &&
            error.constraint === 'overtime_authorization_active_no_overlap') {
          throw overtimeGrantOverlap(null)
        }
        throw error
      })
    },

    /**
     * `POST /overtime-authorizations/{id}/revoke` (P3-T28, PD-343; PD-344 review deltas). An
     * existing-row mutation — 200, never a delete (INV-10; the app role holds no DELETE grant
     * and its UPDATE grant covers exactly the five columns set below plus `consumed_seconds`,
     * which revocation never moves). ONE transaction: lock the row, resolve the reason code,
     * check the source state, set the five revocation fields, re-read the shared projection,
     * write the ONE `audit_event` carrying the full mapped before/after images.
     *
     * The LOCKING read is scoped by the caller's legal entity (`ctx.legalEntityId`, filled by
     * the controller from the session principal — `queue.service.ts`'s `performQueueAction`
     * is the landed precedent for this exact shape): a row in another entity comes back as no
     * row, the same repository-style "does not exist" a genuinely missing id throws, and the
     * controller's `notFoundOn404` renders both as the one 404 — never a 403. The context
     * MUST carry the entity: an unscoped locking read here would be the `findPunchById`
     * defect class, so a missing `legalEntityId` throws loudly instead of building one.
     *
     * `reason_code_id` IS RESOLVED IN THE SAME LEGAL ENTITY, in this transaction, BEFORE any
     * UPDATE or audit write (PD-344): `revokeAuthorizationSchema` validates the body's SHAPE
     * and cannot see the tenant boundary, and 0303's FK would accept a reason code belonging
     * to another legal entity — the same hole `assertCreateReferencesResolve` closes for
     * `create` (P3-FIX-06). A foreign or missing reason is the same per-field 422
     * `ValidationFailed` a create-time reference gets, with exactly one `not_found` entry at
     * `reason_code_id`; nothing has been written when it fires, so no rollback debris.
     *
     * NON-`authorised` SOURCE STATES ARE REFUSED, not re-written. `expired` would trip 0303's
     * `overtime_authorization_live_is_clean` CHECK (23514 → 500) the moment `revoked_*` moved
     * onto it; a second `revoked` hits no CHECK at all and would silently overwrite who
     * revoked the authorisation, and when — `queue.service.ts`'s `resolve()` documents the
     * identical hazard. Both answer the same 409 that lane's `assertQueueItemStatusAdmits`
     * settled on for a refusal about the ROW'S OWN state: `DatedRowStarted`, the established
     * reuse when `packages/contracts` is out of scope and no closer code exists.
     *
     * The request's `note` lands TWICE, by design (`authorisation.ts:263-267`): as the row's
     * `revoke_note` (the migration's revocation-only column — `note` itself is insert-only
     * by grant) and as the `audit_event`'s `reason`, beside the request's `reason_code_id`.
     * The audit's `before`/`after` are the FULL MAPPED rows (PD-344) — the same
     * `OvertimeAuthorizationRow` projection the response returns, so the event shows the
     * document, scope, period and actors beside the revocation fields, not a one-key diff.
     */
    async revoke(
      id: string,
      input: RevokeAuthorizationInput,
      ctx: AuthorisationWriteContext,
    ): Promise<OvertimeAuthorizationRow> {
      // PD-344: REQUIRED, exactly as `create` requires it — never an unscoped query built
      // from an absent entity.
      if (!ctx.legalEntityId) {
        throw new Error('overtime-authorization.service: revoke() called with no legalEntityId on ctx')
      }
      const legalEntityId = ctx.legalEntityId

      return inTransaction(async (tx) => {
        const { rows: lockedRows } = await tx.query<OvertimeAuthorizationRawRow>(
          `SELECT ${AUTHORIZATION_ROW_COLUMNS}
             FROM overtime_authorization oa
             ${AUTHORIZATION_ROW_JOINS}
            WHERE oa.id = $1 AND oa.legal_entity_id = $2
            FOR UPDATE OF oa`,
          [id, legalEntityId],
        )
        const before = lockedRows[0]
        if (!before) {
          throw new Error(`overtime_authorization ${id} does not exist`)
        }

        // R2-010/PD-565: refused up front too — revoking a closed-month authorisation is the
        // same class of mutation as creating one; the ROW's own window, since a revoke body
        // carries no dates of its own.
        await assertAuthorisationPeriodOpen(tx, before.department_id, before.from_date, before.to_date)
        await assertAuthorizationScopeHasNoClientFinalDays(tx, {
          legalEntityId,
          scopeKind: before.scope_kind,
          scopeRef: before.scope_ref,
          fromDate: before.from_date,
          toDate: before.to_date,
        })

        // PD-344: the reason code must resolve in the CALLER's legal entity before anything
        // moves — the schema cannot see tenancy and 0303's FK does not enforce it.
        const { rows: reasonRows } = await tx.query<{ id: string; domain: string; retired_at: Date | null }>(
          'SELECT id, domain, retired_at FROM reason_code WHERE id = $1 AND legal_entity_id = $2',
          [input.reason_code_id, legalEntityId],
        )
        // PD-571: and it must be a live A-21 OT reason — the list A-17's revoke dialog offers.
        const reasonError = reasonRows[0]
          ? otReasonFieldError(reasonRows[0], 'سبب الإلغاء')
          : {
              path: 'reason_code_id',
              code: 'not_found',
              message_en: 'no reason_code row named by reason_code_id',
              message_ar: 'سبب الإلغاء غير موجود',
            }
        if (reasonError) {
          const fields: FieldError[] = [reasonError]
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 422,
            messageAr: 'مرجع غير صالح في طلب إلغاء التفويض',
            messageEn: 'the revoke reason code does not resolve in the caller’s legal entity',
            details: { fields },
          })
        }

        if (before.status !== 'authorised') {
          const authorizationSubject = [
            before.department_name_ar,
            before.from_date,
            before.to_date,
          ]
            .filter((part): part is string => Boolean(part))
            .join(' · ') || 'التفويض المحدد'
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DatedRowStarted,
            status: 409,
            messageAr: `تفويض الساعات الإضافية ${authorizationSubject} ليس في حالة «معتمد» — لا يمكن إلغاؤه`,
            messageEn:
              `the overtime authorisation ${authorizationSubject} is '${before.status}' — only an 'authorised' ` +
              'row can be revoked',
            details: { authorization_id: id, status: before.status },
          })
        }

        await tx.query(
          `UPDATE overtime_authorization
              SET status = 'revoked',
                  revoked_by = $2,
                  revoked_at = now(),
                  revoke_reason_code_id = $3,
                  revoke_note = $4
            WHERE id = $1`,
          [id, ctx.actorId, input.reason_code_id, input.note],
        )

        // Domain constraint 6: the SAME projection `create` and `list` return — re-read
        // inside the transaction so both the audit's after image and the response are what
        // was committed.
        const { rows } = await tx.query<OvertimeAuthorizationRawRow>(
          `SELECT ${AUTHORIZATION_ROW_COLUMNS}
             FROM overtime_authorization oa
             ${AUTHORIZATION_ROW_JOINS}
            WHERE oa.id = $1`,
          [id],
        )
        const afterRow = rows[0]
        if (!afterRow) {
          throw new Error(`overtime_authorization ${id} does not exist after revoke`)
        }
        const after = mapAuthorizationRow(afterRow)

        // The audit event carries the REQUEST's note and reason code — never `ctx.reason`:
        // the revoke body is where the authoriser's «لماذا» lives (`authorisation.ts:263-267`).
        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: before.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'overtime_authorization',
          entityId: id,
          action: 'update',
          before: mapAuthorizationRow(before),
          after,
          reason: input.note,
          reasonCodeId: input.reason_code_id,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })

        // P4-FIX-12c (spec §2.9): a revoke is a classification trigger too. The scope and
        // window are the ROW's own (the request carries no scope), and the run it opens
        // moves the affected records' split back to unauthorised — the reverse of the
        // create above. Same transaction, after the revocation and its audit event.
        await overtimeAuthorisationHooks.run({
          tx,
          legalEntityId,
          authorisationId: id,
          change: 'revoked',
          scope: { kind: before.scope_kind, ref: before.scope_ref },
          fromDate: before.from_date,
          toDate: before.to_date,
          ctx,
        })

        return after
      })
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

      const fromJoin = `overtime_authorization oa
                        JOIN department d ON d.id = oa.department_id`

      const result = await pagedList<OvertimeAuthorizationRow, OvertimeAuthorizationListResponse['totals']>(pool, {
        select: `${AUTHORIZATION_ROW_COLUMNS}, oa.hours_ceiling AS hours_ceiling_value`,
        from: `${fromJoin} ${AUTHORIZATION_ROW_JOINS}`,
        where: base.text,
        values: base.values,
        orderBy: ['authorised_at DESC', 'id'],
        aggregates: {
          ceiling_hours: `COALESCE(SUM(hours_ceiling_value), 0)::numeric(10, 2)::text`,
          uncapped_count: `count(*) FILTER (WHERE hours_ceiling_value IS NULL)`,
          // Keep this aggregate alias distinct from the row's own consumed_seconds column;
          // pagedList removes aggregate aliases from page rows before mapRow runs.
          consumed_seconds_total: `COALESCE(SUM(consumed_seconds), 0)`,
          authorised_count: `count(*) FILTER (WHERE status = 'authorised')`,
          revoked_count: `count(*) FILTER (WHERE status = 'revoked')`,
          expired_count: `count(*) FILTER (WHERE status = 'expired')`,
        },
        mapRow: (raw) => mapAuthorizationRow(raw as OvertimeAuthorizationRawRow),
        mapTotals: (raw) => ({
          ceiling_hours: String(raw.ceiling_hours ?? '0.00'),
          uncapped_count: Number(raw.uncapped_count ?? 0),
          consumed: { seconds: Number(raw.consumed_seconds_total ?? 0) },
          authorised_count: Number(raw.authorised_count ?? 0),
          revoked_count: Number(raw.revoked_count ?? 0),
          expired_count: Number(raw.expired_count ?? 0),
        }),
        page: pageOf(query),
      })

      return {
        rows: result.rows,
        total_row_count: result.total_row_count,
        totals: result.totals,
      }
    },

    /**
     * `GET /overtime/unauthorised` (P3-T28, PD-343) — THE HONEST PHASE-3 ZERO, exactly. The
     * quantity on every `UnauthorisedOvertimeRow` comes from phase 4's
     * `day_classification.unauthorised_overtime_hours` via the `unauthorised_overtime` queue
     * detector, and both are phase 4's (`authorisation.ts:417-426`: "PHASE 3 SHIPS THIS
     * ENDPOINT EMPTY, and that is correct rather than unfinished"). Inferring the number from
     * `attendance_record.payable_seconds`, an authorisation ceiling, or queue evidence is
     * exactly what PD-343 forbids — the gate spec seeds a 12 h payable record beside a 1 h
     * ceiling so a synthetic `payable − ceiling` proxy cannot pass by accident. The query is
     * still fully validated at the controller (`unauthorisedOvertimeQuerySchema`) so the
     * contract the phase-4 reader will honour is exercised today.
     */
    async unauthorised(): Promise<UnauthorisedOvertimeListResponse> {
      return {
        rows: [],
        total_row_count: 0,
        totals: {
          unauthorised: { seconds: 0 },
          contract_count: 0,
          blocking_count: 0,
        },
      }
    },
  }
}
