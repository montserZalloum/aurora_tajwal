import {
  AUTHORIZATION_DOCUMENT_PART,
  DOMAIN_ERROR_CODES,
  DomainError,
  Hours,
  OT_SCOPE_REF_TARGET,
  type AuthorizationDocumentPart,
  type CreateAuthorizationInput,
  type FieldError,
  type OtAuthorizationStatus,
  type OtScopeKind,
  type OvertimeAuthorizationRow,
} from '@tajwal/contracts'
import { NotFoundException } from '@nestjs/common'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { scoped } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import type { Tx } from '../../../platform/db/tx.js'
import { assertNoFrozenPeriod } from '../../../platform/periods/frozen-periods.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { requestScope } from '../../../platform/http/session.guard.js'

/**
 * The handful of things `overtime-authorization.controller.ts` and
 * `overtime-authorization.service.ts` both need, COPIED rather than imported across the
 * module boundary — exactly as `ingestion/import-support.ts`'s own header explains for the
 * identical shape of file: CONVENTIONS §1 routes cross-module imports through a module's own
 * `index.ts`, and there is no shared `operations/attendance/support.ts` for this wave's three
 * lanes to fight over. This file exists so THIS lane's own two new files have nothing to fight
 * over either.
 */

/** `overtime_authorization` is scoped only by `legal_entity` (CONVENTIONS §3) — the same
 *  reasoning `import-support.ts`'s `LEGAL_ENTITY_SCOPE` records. */
export const LEGAL_ENTITY_SCOPE = { legal_entity: 'legal_entity_id' } as const

/** Shared by POST validation and A-17's narrow picker: only human staff may request OT. */
export const STAFF_REQUESTER_ACCOUNT_PREDICATE = "ua.realm = 'staff' AND ua.is_system = false"

/**
 * Builds the scoped staff account lookup for create validation and A-17's requester
 * picker. Entity-scoped users retain the legal-entity query; department/site users anchor
 * eligibility to the target department. Keep the legacy query's outer WHERE shape:
 * `scoped()` inspects query text to choose its connector, so a subquery WHERE can bind a
 * tenancy predicate to the wrong join.
 */
export function scopedStaffRequesterAccountQuery(
  ctx: ScopeContext,
  options: {
    select: string
    accountId?: string
    excludeAccountId?: string
    activeOnly?: boolean
    departmentId?: string
  },
): { text: string; values: unknown[] } {
  // Keep the established entity path unchanged. Department/site permissions use
  // the target department as their anchor because overtime_authorization itself
  // is stored at legal-entity scope.
  if (!ctx.scopes.some((scope) => scope.kind === 'legal_entity')) {
    return lowerScopeStaffRequesterQuery(ctx, options)
  }

  const values: unknown[] = []
  const predicates = [STAFF_REQUESTER_ACCOUNT_PREDICATE]
  if (options.activeOnly) predicates.push("ua.status = 'active'")
  if (options.accountId !== undefined) {
    values.push(options.accountId)
    predicates.push(`ua.id = $${values.length}`)
  }
  if (options.excludeAccountId !== undefined) {
    values.push(options.excludeAccountId)
    predicates.push(`ua.id <> $${values.length}`)
  }
  return scopedByLegalEntity(
    {
      text: `SELECT ${options.select} FROM user_account ua WHERE ${predicates.join(' AND ')}`,
      values,
    },
    ctx,
    'ua.legal_entity_id',
  )
}

function lowerScopeStaffRequesterQuery(
  ctx: ScopeContext,
  options: {
    select: string
    accountId?: string
    excludeAccountId?: string
    activeOnly?: boolean
    departmentId?: string
  },
): { text: string; values: unknown[] } {
  const departmentRefs = [...new Set(ctx.scopes.filter((scope) => scope.kind === 'department').map((scope) => scope.ref))]
  const siteRefs = [...new Set(ctx.scopes.filter((scope) => scope.kind === 'site').map((scope) => scope.ref))]
  const values: unknown[] = [departmentRefs, siteRefs, ctx.asOf]
  let targetDepartmentFilter = ''
  if (options.departmentId !== undefined) {
    values.push(options.departmentId)
    targetDepartmentFilter = ` AND d.id = $${values.length}`
  }

  const predicates = [STAFF_REQUESTER_ACCOUNT_PREDICATE]
  if (options.activeOnly) predicates.push("ua.status = 'active'")
  if (options.accountId !== undefined) {
    values.push(options.accountId)
    predicates.push(`ua.id = $${values.length}`)
  }
  // A lower-scoped head can see themselves in this narrow picker as requested by
  // the A-17 workflow. The controller's existing SOD check still refuses self-approval.
  // Entity-scoped callers retain their previous exclusion above.
  const targetScopeMatches = `(
    (requester_scope.scope_kind = 'department' AND requester_scope.scope_ref = target_department.id)
    OR (requester_scope.scope_kind = 'site' AND requester_scope.scope_ref = target_department.site_id)
    OR (requester_scope.scope_kind = 'legal_entity' AND requester_scope.scope_ref = target_department.legal_entity_id)
    OR (requester_scope.scope_kind = 'client' AND requester_scope.scope_ref = target_department.client_id)
  )`
  const actorIndex = values.length + 1
  values.push(ctx.principal.userAccountId)

  return {
    text: `WITH target_departments AS (
      SELECT d.id, d.site_id, d.legal_entity_id, s.client_id
        FROM department d
        JOIN site s ON s.id = d.site_id
       WHERE (d.id = ANY($1::text[]) OR d.site_id = ANY($2::text[]))${targetDepartmentFilter}
    )
    SELECT ${options.select}
      FROM user_account ua
     WHERE ${predicates.join(' AND ')}
       AND (
         (ua.id = $${actorIndex} AND EXISTS (SELECT 1 FROM target_departments))
         OR EXISTS (
           SELECT 1
             FROM data_scope requester_scope
             JOIN target_departments target_department ON ${targetScopeMatches}
            WHERE requester_scope.user_account_id = ua.id
              AND requester_scope.withdrawn_at IS NULL
              AND requester_scope.valid_from <= $3::date
              AND (requester_scope.valid_to IS NULL OR $3::date < requester_scope.valid_to)
              AND ua.legal_entity_id = target_department.legal_entity_id
         )
       )`,
    values,
  }
}

function departmentScopeRefs(ctx: ScopeContext): { departments: string[]; sites: string[] } {
  return {
    departments: [...new Set(ctx.scopes.filter((scope) => scope.kind === 'department').map((scope) => scope.ref))],
    sites: [...new Set(ctx.scopes.filter((scope) => scope.kind === 'site').map((scope) => scope.ref))],
  }
}

function departmentQueryForCaller(ctx: ScopeContext, departmentId: string): { text: string; values: unknown[] } {
  if (ctx.scopes.some((scope) => scope.kind === 'legal_entity')) {
    return scopedByLegalEntity(
      { text: 'SELECT legal_entity_id FROM department WHERE id = $1', values: [departmentId] },
      ctx,
    )
  }
  const refs = departmentScopeRefs(ctx)
  return {
    text: `SELECT d.legal_entity_id
             FROM department d
            WHERE d.id = $1
              AND (d.id = ANY($2::text[]) OR d.site_id = ANY($3::text[]))`,
    values: [departmentId, refs.departments, refs.sites],
  }
}

/** Target a reference/reason read through the department grant without passing a nested
 *  WHERE through `scoped()` (whose connector check would attach it to a join). */
function lowerScopeReferenceQuery(
  ctx: ScopeContext,
  table: string,
  selectedColumns: string,
  referenceId: string,
  departmentId: string,
  scopeKind?: OtScopeKind,
  fromDate?: string,
  toDate?: string,
): { text: string; values: unknown[] } {
  const refs = departmentScopeRefs(ctx)
  const values: unknown[] = [referenceId, departmentId, refs.departments, refs.sites]
  const withinWindow = (alias: string) => {
    if (fromDate === undefined || toDate === undefined) return ''
    values.push(fromDate, toDate)
    const fromIndex = values.length - 1
    const toIndex = values.length
    return ` AND ${alias}.effective_from <= $${toIndex}::date
             AND (${alias}.effective_to IS NULL OR ${alias}.effective_to > $${fromIndex}::date)`
  }

  let targetMatch = ''
  if (scopeKind === 'person_day' || scopeKind === 'person_period') {
    const window = withinWindow('target_contract')
    targetMatch = ` AND EXISTS (
      SELECT 1 FROM employment_contract target_contract
       WHERE target_contract.person_id = ref.id
         AND target_contract.department_id = target.id${window}
    )`
  } else if (scopeKind === 'contract_period') {
    const window = withinWindow('ref')
    targetMatch = ` AND ref.department_id = target.id${window}`
  } else if (scopeKind === 'department_period') {
    targetMatch = ' AND ref.id = target.id'
  }

  return {
    text: `SELECT ${selectedColumns}
             FROM ${table} ref
             JOIN department target ON target.id = $2
            WHERE ref.id = $1
              AND ref.legal_entity_id = target.legal_entity_id
              AND (target.id = ANY($3::text[]) OR target.site_id = ANY($4::text[]))${targetMatch}`,
    values,
  }
}

export function scopedByLegalEntity<Q extends { text: string; values: unknown[] }>(
  query: Q,
  ctx: ScopeContext,
  column = 'legal_entity_id',
): Q {
  return scoped(query, ctx, { legal_entity: column }) as Q
}

/** Builds the `WriteContext` every repository write needs, from the request's `ScopeContext`
 *  plus the request id `bootstrap.ts`'s request-context middleware stamps on every call.
 *  Does NOT fill `legalEntityId` (`AuthorisationWriteContext`, below) — `create()` needs the
 *  department's own resolved entity, not the caller's principal, so the controller spreads
 *  this and adds it separately, after `assertCreateReferencesResolve` returns it. */
export function writeContextFrom(req: HttpRequest, reason?: string): WriteContext {
  const scope = requestScope(req)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: req.requestId,
    reason,
    ip: req.ip,
  }
}

/**
 * `WriteContext` carries no legal entity at all (the platform gap `queue-support.ts:41-53`
 * records for a sibling module) — widened here, OPTIONALLY, for the same reason that file
 * gives: a REQUIRED field would break any hand-built `WriteContext` a spec constructs itself.
 * `create()` reads `legalEntityId` off this to bind `overtime_authorization.legal_entity_id`
 * EXPLICITLY (P3-FIX-06) rather than let the column DEFAULT silently supply the wrong entity.
 */
export type AuthorisationWriteContext = WriteContext & { legalEntityId?: string }

/**
 * `MultipartPart` declared structurally rather than as `Express.Multer.File`, for
 * `import-support.ts`'s own reason: multer ships inside `@nestjs/platform-express` and
 * `@types/multer` is not a dependency of this workspace.
 */
export type MultipartPart = {
  buffer: Buffer
  mimetype: string
  originalname?: string
  size: number
}

/**
 * The «مستند مساند» once the controller has BOTH read it off the multipart request AND
 * confirmed it exists — `AuthorizationDocumentPart` (`authorisation.ts:213-219`) plus the
 * actual bytes the contract type itself does not carry.
 *
 * ⚠️ CONTRACT GAP, reported rather than fixed (`packages/` is off limits to this lane):
 * `CreateAuthorizationRequest.document: AuthorizationDocumentPart` has no `bytes` field, so
 * the exported type alone cannot carry what `ObjectStore.put()` needs to actually write the
 * document. This type is the local widening that closes the gap without touching
 * `packages/contracts`: the controller builds one of these and hands it to the service typed
 * as the narrower `CreateAuthorizationRequest` (an object, not a fresh literal, so TypeScript's
 * excess-property check does not fire); the service reads it back with the one `as` in this
 * lane, justified by this comment being the only place that constructs the value.
 */
export type AuthorizationDocumentUpload = AuthorizationDocumentPart & { bytes: Uint8Array }

/**
 * PRD-INV-21: the 422 for "this endpoint is multipart and carried no document part", raised
 * BEFORE the transaction opens and before any object-store write — `authorisation.ts:129-136`'s
 * own doc comment names this file's caller as the guard. Copied from `import-support.ts`'s
 * `multipartPart()`, adapted to the named part (`AUTHORIZATION_DOCUMENT_PART`, not `'file'`)
 * and to return the bytes alongside the claimed metadata (see `AuthorizationDocumentUpload`).
 */
export function multipartPart(part: MultipartPart | undefined): AuthorizationDocumentUpload {
  if (!part) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'لم يصل مستند مع الطلب',
      messageEn: `this endpoint is multipart and carried no file part named "${AUTHORIZATION_DOCUMENT_PART}"`,
      details: {
        fields: [
          {
            path: AUTHORIZATION_DOCUMENT_PART,
            code: 'required',
            message_en: `a multipart part named "${AUTHORIZATION_DOCUMENT_PART}" is required — PRD-INV-21`,
            message_ar: 'المستند المساند مطلوب',
          },
        ],
      },
    })
  }
  return {
    filename: part.originalname ?? '',
    content_type: part.mimetype,
    byte_size: part.size,
    bytes: new Uint8Array(part.buffer.buffer, part.buffer.byteOffset, part.buffer.byteLength),
  }
}

/**
 * Restates, as one 422 raised by the CONTROLLER before `objects.put()` and before the
 * transaction opens, three refusals 0303 would otherwise only raise AFTER the document is
 * already on the volume (P3-T10 REWORK item 1 and item 3):
 *
 *   - `scope_ref` — 0303 stores it as one untyped `TEXT` with no foreign key (`:47`), so a
 *     person-scoped authorisation can currently name any 64-character string and `cover()`
 *     will simply never match it. `OT_SCOPE_REF_TARGET` (`authorisation.ts:88-96`) is the
 *     table each `scope_kind` names, and its own doc comment says the SERVICE resolves
 *     through it for exactly this reason — imported rather than switched on, so a sixth
 *     `OtScopeKind` is a compile error here, not a missing branch.
 *   - `department_id` — the FK `0303:52` (`REFERENCES department(id)`) would raise as a bare
 *     `23503` after the store; every scope kind requires one (third meeting §1.2).
 *   - `reason_code_id` — the FK `0303:63` (`REFERENCES reason_code(id)`), same reasoning.
 *   - `overtime_authorization_department_scope_agrees` (`0303:95-96`) — a `department_period`
 *     scope stores its department twice (once as the scope's referent, once as the
 *     department it is recognised in) and the CHECK is what makes the two agree;
 *     `createAuthorizationSchema`'s `superRefine` restates the CHECK beside it
 *     (`person_day_is_one_day`) but not this one.
 *
 * Every failing check lands in the SAME 422, per field, the way `multipartPart()`'s own
 * `ValidationFailed` does — a caller who got two things wrong should not have to round-trip
 * twice to learn about the second.
 *
 * ALL THREE LOOKUPS ARE SCOPED BY THE CALLER'S LEGAL ENTITY (P3-FIX-06), the same shape
 * `findPunchById` uses (`ingestion/punches.service.ts:141-150`): a caller in one legal entity
 * naming another entity's department, scope reference or reason code by id must get the SAME
 * `not_found` field error a genuinely missing id gets — never a resolved reference the write
 * below would then inherit (P3-T29's tenancy probe 8, and the appendix's §3.8 finding). The
 * department's OWN `legal_entity_id` is returned to the caller once resolved, in scope, so
 * `create()`'s INSERT can bind it explicitly rather than let the column DEFAULT choose.
 *
 * THE THREE LOOKUPS ARE ALSO CHECKED AGAINST EACH OTHER (P3-T29 review, S1). "Scoped by the
 * caller" is not "scoped to ONE entity": a principal can legitimately hold `data_scope` rows
 * over TWO legal entities, and each lookup above only proves its own reference is inside
 * *some* entity that principal covers — never that all three name the SAME one. Without this
 * check, such a principal could name a department in entity A and a reason code in entity B
 * and the row would land in A (the department's entity, per the return below) carrying a
 * reason code that belongs to B. So once every reference is individually found, each of
 * `scope_ref` and `reason_code_id` is compared against the DEPARTMENT's own `legal_entity_id`
 * — the department is the anchor because `create()` already binds the write to it — and a
 * disagreement is the same per-field 422 as a reference that resolved to nothing.
 */
/**
 * PD-571: the one `reason_code.domain` an OT authorisation's reason may come from — A-17's
 * own `useReasonCodes('overtime_authorization')`, edited on A-21. The FK into `reason_code`
 * accepts any domain, so without this an SS, advance or payroll code (or a retired OT code
 * A-17 no longer offers) would authorise overtime through the API.
 */
export const OT_AUTHORIZATION_REASON_DOMAIN = 'overtime_authorization'

/** The per-field refusal for a reason that resolved but is not a live OT reason, or null. */
export function otReasonFieldError(
  row: { domain: string; retired_at: Date | string | null },
  messageAr: string,
): FieldError | null {
  if (row.domain !== OT_AUTHORIZATION_REASON_DOMAIN) {
    return {
      path: 'reason_code_id',
      code: 'wrong_domain',
      message_en: `reason_code_id is a '${row.domain}' reason, not an '${OT_AUTHORIZATION_REASON_DOMAIN}' one (A-21)`,
      message_ar: `${messageAr} ليس من أسباب اعتماد العمل الإضافي — اختر سبباً من شاشة رموز الأسباب (A-21)`,
    }
  }
  if (row.retired_at !== null) {
    return {
      path: 'reason_code_id',
      code: 'retired',
      message_en: 'reason_code_id names a retired reason code',
      message_ar: `${messageAr} مؤرشف ولا يُستخدم لقيد جديد`,
    }
  }
  return null
}

export async function assertCreateReferencesResolve(
  body: CreateAuthorizationInput,
  ctx: ScopeContext,
): Promise<{ legalEntityId: string }> {
  const pool = appPool()
  const scopeRefTable = OT_SCOPE_REF_TARGET[body.scope_kind]
  const legalEntityScoped = ctx.scopes.some((scope) => scope.kind === 'legal_entity')

  const scopeRefQuery = legalEntityScoped
    ? scopedByLegalEntity(
      { text: `SELECT legal_entity_id FROM ${scopeRefTable} WHERE id = $1`, values: [body.scope_ref] },
      ctx,
    )
    : lowerScopeReferenceQuery(
      ctx, scopeRefTable, 'ref.legal_entity_id', body.scope_ref, body.department_id,
      body.scope_kind, body.from_date, body.to_date,
    )
  const departmentQuery = departmentQueryForCaller(ctx, body.department_id)
  const reasonCodeQuery = legalEntityScoped
    ? scopedByLegalEntity(
      { text: 'SELECT legal_entity_id, domain, retired_at FROM reason_code WHERE id = $1', values: [body.reason_code_id] },
      ctx,
    )
    : lowerScopeReferenceQuery(
      ctx, 'reason_code', 'ref.legal_entity_id, ref.domain, ref.retired_at',
      body.reason_code_id, body.department_id,
    )
  // R2-006 (rules-engine QA run 02): `requested_by` names the STAFF USER who requested the
  // overtime (0303's `requested_by <> authorised_by` CHECK, PRD §7.3) — never checked for
  // existence before this fix, so A-17's own bug (posting the targeted employee's PERSON id)
  // silently passed the CHECK forever (a person id can never equal a session's account id)
  // while `requested_by_display_name` stayed null and the audit trail named nobody real.
  // `realm = 'staff'`: the segregation this column exists for is staff-internal (§7.3, "a
  // supervisor may not approve his own overtime") — an external account requesting overtime
  // has no meaning here.
  const requestedByQuery = scopedStaffRequesterAccountQuery(ctx, {
    select: 'ua.legal_entity_id',
    accountId: body.requested_by,
    departmentId: body.department_id,
  })

  const [scopeRefResult, departmentResult, reasonCodeResult, requestedByResult] = await Promise.all([
    pool.query<{ legal_entity_id: string }>(scopeRefQuery.text, scopeRefQuery.values),
    pool.query<{ legal_entity_id: string }>(departmentQuery.text, departmentQuery.values),
    pool.query<{ legal_entity_id: string; domain: string; retired_at: Date | null }>(reasonCodeQuery.text, reasonCodeQuery.values),
    pool.query<{ legal_entity_id: string }>(requestedByQuery.text, requestedByQuery.values),
  ])
  const scopeRefRow = scopeRefResult.rows[0]
  const departmentRow = departmentResult.rows[0]
  const reasonCodeRow = reasonCodeResult.rows[0]
  const requestedByRow = requestedByResult.rows[0]

  const fields: FieldError[] = []
  if (!scopeRefRow) {
    fields.push({
      path: 'scope_ref',
      code: 'not_found',
      message_en: `no ${scopeRefTable} row named by scope_ref for scope_kind "${body.scope_kind}"`,
      message_ar: 'المرجع المحدد للنطاق غير موجود',
    })
  }
  if (!departmentRow) {
    fields.push({
      path: 'department_id',
      code: 'not_found',
      message_en: 'no department row named by department_id',
      message_ar: 'القسم غير موجود',
    })
  }
  if (!reasonCodeRow) {
    fields.push({
      path: 'reason_code_id',
      code: 'not_found',
      message_en: 'no reason_code row named by reason_code_id',
      message_ar: 'سبب الطلب غير موجود',
    })
  } else {
    const domainError = otReasonFieldError(reasonCodeRow, 'سبب الطلب')
    if (domainError) fields.push(domainError)
  }
  if (!requestedByRow) {
    fields.push({
      path: 'requested_by',
      code: 'not_found',
      message_en: 'requested_by does not name an existing staff user_account',
      message_ar: 'مقدِّم الطلب غير موجود — يجب أن يكون حساب مستخدم من طاقم العمل',
    })
  }
  // S1: each reference resolved INDIVIDUALLY inside the caller's scope, but a principal
  // scoped to more than one legal entity could still mix them — the department is the
  // anchor (create() binds the write to ITS entity), so scope_ref and reason_code_id must
  // each agree with it.
  if (scopeRefRow && departmentRow && scopeRefRow.legal_entity_id !== departmentRow.legal_entity_id) {
    fields.push({
      path: 'scope_ref',
      code: 'legal_entity_mismatch',
      message_en: 'scope_ref resolves in a different legal entity than department_id',
      message_ar: 'يعود المرجع المحدد للنطاق إلى كيان قانوني مختلف عن القسم',
    })
  }
  if (reasonCodeRow && departmentRow && reasonCodeRow.legal_entity_id !== departmentRow.legal_entity_id) {
    fields.push({
      path: 'reason_code_id',
      code: 'legal_entity_mismatch',
      message_en: 'reason_code_id resolves in a different legal entity than department_id',
      message_ar: 'يعود سبب الطلب إلى كيان قانوني مختلف عن القسم',
    })
  }
  if (requestedByRow && departmentRow && requestedByRow.legal_entity_id !== departmentRow.legal_entity_id) {
    fields.push({
      path: 'requested_by',
      code: 'legal_entity_mismatch',
      message_en: 'requested_by resolves in a different legal entity than department_id',
      message_ar: 'يعود مقدِّم الطلب إلى كيان قانوني مختلف عن القسم',
    })
  }
  // 0303's `overtime_authorization_department_scope_agrees` CHECK, restated so a mismatch
  // answers 422 rather than a 23514 after the document has already been uploaded.
  if (body.scope_kind === 'department_period' && body.scope_ref !== body.department_id) {
    fields.push({
      path: 'scope_ref',
      code: 'department_scope_mismatch',
      message_en: 'a department_period scope_ref must equal department_id',
      message_ar: 'يجب أن يطابق نطاق القسم معرّف القسم',
    })
  }

  if (fields.length > 0) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'مرجع غير صالح في طلب اعتماد الساعات الإضافية',
      messageEn: 'one or more references in the overtime authorisation request do not resolve',
      details: { fields },
    })
  }

  // `departmentRow` is guaranteed here — every branch above that could have left it unset
  // already threw.
  return { legalEntityId: departmentRow!.legal_entity_id }
}

/**
 * R2-010/PD-565 + classification freshness (30 Sep 2026) — an overtime authorisation is a payroll/classification INPUT (spec §2.14:
 * it changes what a record's overtime MEANS, authorised vs unauthorised), so the owner's rule
 * for a closed month ("protected from … any other action that could mutate its
 * attendance/payroll inputs") reaches it too. A proposed month is frozen until withdrawal;
 * closed-period refusal remains PeriodClosed with the same details.
 *
 * The shared frozen-period helper preserves this writer's old `PeriodClosed` details while
 * adding the proposed-month refusal. `to_date` is inclusive (0303's own column), matching
 * the helper's inclusive date range; a range straddling months names the earliest frozen one.
 */
export async function assertAuthorisationPeriodOpen(
  tx: Tx,
  departmentId: string,
  fromDate: string,
  toDate: string,
): Promise<void> {
  await assertNoFrozenPeriod(tx, { departmentIds: [departmentId], from: fromDate, to: toDate })
}

/** Everything this lane puts in the object store goes in one bucket, named for what it is —
 *  `document.service.ts`'s own `DOCUMENT_BUCKET` convention. */
export const AUTHORIZATION_DOCUMENT_BUCKET = 'overtime-authorization-documents'

/**
 * The repository-style "… does not exist" the service's scoped locking read throws for a
 * missing OR foreign `overtime_authorization` id (P3-T28, PD-343) — translated to a 404 the
 * same way every other controller in this module does (`queue-support.ts`'s own
 * `notFoundOn404`, copied rather than imported across the lane boundary). A foreign id must
 * be indistinguishable from a missing one — never a 403 (`tenancy-probe.spec.ts`'s revoke
 * probe).
 */
export async function notFoundOn404<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (error instanceof Error && error.message.includes('does not exist')) {
      throw new NotFoundException(error.message)
    }
    throw error
  }
}

/**
 * `overtime_authorization`, column for column, JOINED with `stored_object` (`document_name`,
 * `document_size_bytes`) and `reason_code` (`reason_code_name_ar`) — `authorisation.ts:342-345`'s
 * own note on which fields are not columns. Shared between `list()` and `create()`'s post-insert
 * read-back so both answer with the SAME projection (this task's domain constraint 6).
 *
 * Every date/timestamp is cast `::text` — `platform/db/pool.ts`'s own comment on why a
 * TIMESTAMPTZ read without one arrives as a JS `Date` at the wrong instant; `punches.service.ts`
 * casts identically for the same reason.
 */
export const AUTHORIZATION_ROW_COLUMNS = `
  oa.id, oa.legal_entity_id, oa.scope_kind, oa.scope_ref, oa.department_id,
  oa.from_date::text AS from_date, oa.to_date::text AS to_date,
  oa.hours_ceiling::text AS hours_ceiling, oa.consumed_seconds,
  oa.document_key, so.original_name AS document_name, so.size_bytes AS document_size_bytes,
  oa.reason_code_id, rc.name_ar AS reason_code_name_ar,
  oa.requested_by, requested_user.display_name AS requested_by_display_name,
  oa.authorised_by, authorised_user.display_name AS authorised_by_display_name,
  auth_department.name_ar AS department_name_ar,
  oa.authorised_at::text AS authorised_at,
  oa.note, oa.status, oa.revoked_by, oa.revoked_at::text AS revoked_at,
  oa.revoke_reason_code_id, oa.created_at::text AS created_at
`.trim()

/** The joins `AUTHORIZATION_ROW_COLUMNS` needs — `overtime_authorization oa` is the FROM
 *  every caller supplies for itself, because `list()` also joins `department` for its `?site=`
 *  filter and `create()`'s single-row read-back does not need to. */
export const AUTHORIZATION_ROW_JOINS = `
  JOIN stored_object so ON so.key = oa.document_key
  JOIN reason_code rc ON rc.id = oa.reason_code_id
  LEFT JOIN user_account requested_user ON requested_user.id = oa.requested_by
  LEFT JOIN user_account authorised_user ON authorised_user.id = oa.authorised_by
  LEFT JOIN department auth_department ON auth_department.id = oa.department_id
`.trim()

export type OvertimeAuthorizationRawRow = {
  id: string
  legal_entity_id: string
  scope_kind: OtScopeKind
  scope_ref: string
  department_id: string
  from_date: string
  to_date: string
  hours_ceiling: string | null
  consumed_seconds: number
  document_key: string
  document_name: string | null
  document_size_bytes: string
  reason_code_id: string
  reason_code_name_ar: string
  requested_by: string
  requested_by_display_name: string | null
  authorised_by: string
  authorised_by_display_name: string | null
  department_name_ar: string | null
  authorised_at: string
  note: string | null
  status: OtAuthorizationStatus
  revoked_by: string | null
  revoked_at: string | null
  revoke_reason_code_id: string | null
  created_at: string
}

/**
 * Domain constraint 6: `hours_ceiling` is NUMERIC and arrives as a STRING (so `.toBe('20.00')`
 * holds with no formatting) while `document_size_bytes` is BIGINT and also arrives as a
 * string, so it needs `Number()`. `remaining` is computed once, via `Hours`, never
 * `Number(s) * 3600` — exact because two decimal places of an hour is a whole multiple of 36
 * seconds (`authorisation.ts:36-38`'s own note).
 */
export function mapAuthorizationRow(row: OvertimeAuthorizationRawRow): OvertimeAuthorizationRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    scope_kind: row.scope_kind,
    scope_ref: row.scope_ref,
    department_id: row.department_id,
    from_date: row.from_date,
    to_date: row.to_date,
    hours_ceiling: row.hours_ceiling,
    consumed: { seconds: row.consumed_seconds },
    remaining:
      row.hours_ceiling === null
        ? null
        : {
            seconds: Hours.fromDecimalHours(row.hours_ceiling).sub(Hours.fromSeconds(row.consumed_seconds))
              .seconds,
          },
    document_key: row.document_key,
    document_name: row.document_name,
    document_size_bytes: Number(row.document_size_bytes),
    reason_code_id: row.reason_code_id,
    reason_code_name_ar: row.reason_code_name_ar,
    requested_by: row.requested_by,
    requested_by_display_name: row.requested_by_display_name,
    authorised_by: row.authorised_by,
    authorised_by_display_name: row.authorised_by_display_name,
    authorised_at: row.authorised_at,
    note: row.note,
    status: row.status,
    revoked_by: row.revoked_by,
    revoked_at: row.revoked_at,
    revoke_reason_code_id: row.revoke_reason_code_id,
    created_at: row.created_at,
  }
}
