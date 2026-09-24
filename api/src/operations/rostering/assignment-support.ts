import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type AssignmentOverlapDetails,
  type FieldError,
} from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { HttpRequest } from '../../platform/http/http-request.js'
import { requestScope } from '../../platform/http/session.guard.js'

/**
 * Shared helpers for `assignment.service.ts` and `assignment.controller.ts` — kept in
 * their own file, out of `index.ts`, for the same reason `kernel/org/support.ts` is kept
 * out of that module's `index.ts`: none of this is part of `operations/rostering`'s public
 * surface. `kernel/org/support.ts` itself is not imported here — cross-module imports go
 * through a module's `index.ts` only (CONVENTIONS §1), and this file's own idiom is not
 * part of `kernel/org`'s public API either.
 */

/** The same shape `kernel/org/support.ts`'s `writeContextFrom` builds, built locally. */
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
 * The "does not exist" → 404 translation `kernel/org/support.ts` also carries: services
 * throw a plain `Error` naming the row, and only the HTTP layer knows that means 404.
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

/** pg's `exclusion_violation` — `pattern_assignment_no_overlap` (migration 0200, PRD-INV-3). */
const EXCLUSION_VIOLATION = '23P01'
/** pg's `restrict_violation` — `pattern_assignment_matches_contract()`'s guard (migration 0200). */
const RESTRICT_VIOLATION = '23001'

function pgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function pgErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export type ConflictRange = {
  employmentContractId: string
  from: string
  to: string | null
  /** The row this write is itself shrinking or closing — excluded from its own conflict. */
  excludeId?: string
}

export type ConflictingSegment = AssignmentOverlapDetails['conflicting_segment']

/**
 * The overlapping row, by the same key `pattern_assignment_no_overlap` uses. Runs on a
 * FRESH connection (`appPool()`, not the failed transaction's client): once `write()`
 * throws 23P01 the transaction that hit the constraint is aborted and refuses every
 * further query until it rolls back (`kernel/org/support.ts`'s own reasoning, `withOverlapMapped`).
 */
async function findConflictingSegment(range: ConflictRange): Promise<ConflictingSegment | undefined> {
  const { rows } = await appPool().query<ConflictingSegment>(
    `SELECT a.id, a.roster_pattern_id, p.code AS pattern_code, p.name_ar AS pattern_name_ar,
            per.name_ar AS person_name_ar, d.name_ar AS department_name_ar,
            a.valid_from::text AS valid_from,
            to_char(a.valid_from, 'DD/MM/YYYY') AS valid_from_label,
            a.valid_to::text AS valid_to
       FROM pattern_assignment a
       JOIN roster_pattern p ON p.id = a.roster_pattern_id
       JOIN employment_contract ec ON ec.id = a.employment_contract_id
       JOIN person per ON per.id = ec.person_id
       LEFT JOIN department d ON d.id = a.department_id
      WHERE a.employment_contract_id = $1
        AND daterange(a.valid_from, a.valid_to, '[)') && daterange($2::date, $3::date, '[)')
        AND ($4::text IS NULL OR a.id <> $4)
      ORDER BY a.valid_from
      LIMIT 1`,
    [range.employmentContractId, range.from, range.to, range.excludeId ?? null],
  )
  return rows[0]
}

function fieldError(path: string, messageEn: string, messageAr: string): FieldError[] {
  return [{ path, code: 'department_mismatch', message_en: messageEn, message_ar: messageAr }]
}

/**
 * Builds the `409 AssignmentOverlap` envelope from a conflicting row already in hand —
 * the shared tail of `withAssignmentWrite`'s 23P01 branch, factored out so a caller that
 * already KNOWS it has a conflict (no database round trip needed to discover one) can
 * raise the identical envelope without going through a caught SQLSTATE.
 */
export function assignmentOverlapError(
  employmentContractId: string,
  range: { from: string; to: string | null },
  conflicting: ConflictingSegment | undefined,
): DomainError {
  const details: AssignmentOverlapDetails = {
    employment_contract_id: employmentContractId,
    conflicting_segment: conflicting ?? {
      id: '',
      roster_pattern_id: '',
      pattern_code: '',
      pattern_name_ar: null,
      person_name_ar: null,
      department_name_ar: null,
      valid_from: range.from,
      valid_from_label: null,
      valid_to: range.to,
    },
  }
  const who = conflicting
    ? [
        conflicting.person_name_ar,
        conflicting.valid_from_label ?? conflicting.valid_from,
        conflicting.department_name_ar,
        conflicting.pattern_name_ar,
      ]
        .filter((part): part is string => Boolean(part))
        .join(' · ') || 'مقطع قائم'
    : 'مقطع قائم'
  return new DomainError({
    code: DOMAIN_ERROR_CODES.AssignmentOverlap,
    status: 409,
    messageAr: `المقطع المطلوب يتعارض مع ${who}`,
    messageEn: `the requested segment overlaps a segment already on file: ${who}`,
    details,
  })
}

/**
 * Runs a `pattern_assignment` write that may collide with the `EXCLUDE` constraint
 * (`PRD-INV-3`) or with migration 0200's `pattern_assignment_contract_guard` trigger
 * (the department check and the personal-pattern check, case B4), and TRANSLATES
 * whichever one fires into the ONE envelope CONVENTIONS §4 promises.
 *
 * Never a pre-check that could race the write it stands in for (P2-T06 brief;
 * `invariants/inv-03.spec.ts` attempts the overlap directly against the database). The
 * write always runs first; only a real SQLSTATE from the database is ever translated.
 */
export async function withAssignmentWrite<T>(write: () => Promise<T>, range: ConflictRange): Promise<T> {
  try {
    return await write()
  } catch (error) {
    const code = pgErrorCode(error)
    const message = pgErrorMessage(error)

    if (code === EXCLUSION_VIOLATION) {
      const conflicting = await findConflictingSegment(range).catch(() => undefined)
      throw assignmentOverlapError(range.employmentContractId, range, conflicting)
    }

    // The department check (third meeting §3.1): a segment's department_id must equal
    // its contract's. Translated to the shape a form binds to, never duplicated as a
    // second TypeScript check that could disagree with the trigger.
    if (code === RESTRICT_VIOLATION && message.includes('one contract, one department, one roster')) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'قسم المقطع لا يطابق قسم العقد — يجب أن يكون المقطع في قسم العقد نفسه',
        messageEn: `request body failed validation: department_id: ${message}`,
        details: { fields: fieldError('department_id', message, 'قسم المقطع لا يطابق قسم العقد') },
      })
    }

    // The pattern-scope check (PD-503, migration 0311): the pattern belongs to the
    // contract's site, and a department pattern to the segment's own department — a
    // site-wide pattern fits every department of its site.
    if (code === RESTRICT_VIOLATION && message.includes('(PD-503 pattern scope)')) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.ValidationFailed,
        status: 422,
        messageAr: 'النمط لا يناسب عقد الموظف — يجب أن يكون من موقع العقد، ونمطاً لقسمه أو لكل أقسام الموقع',
        messageEn: `request body failed validation: roster_pattern_id: ${message}`,
        details: {
          fields: [{
            path: 'roster_pattern_id',
            code: 'pattern_scope_mismatch',
            message_en: message,
            message_ar: 'النمط ليس من موقع العقد أو ليس لقسمه',
          }],
        },
      })
    }

    // The personal-pattern check (case B4): `roster_pattern.person_id` set means the
    // pattern is assignable only to that person.
    if (code === RESTRICT_VIOLATION && message.includes('(case B4)')) {
      throw new DomainError({
        code: DOMAIN_ERROR_CODES.PersonalPatternMismatch,
        status: 409,
        messageAr: `هذا النمط شخصي ولا يجوز إسناده لهذا الشخص — ${message}`,
        messageEn: `this pattern is personal to another person and cannot be assigned here: ${message}`,
        details: { message },
      })
    }

    throw error
  }
}
