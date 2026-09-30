import {
  DOMAIN_ERROR_CODES,
  DomainError,
  MASKABLE_PERSON_FIELDS,
  REASONED_PERSON_FIELDS,
  type CreatePersonInput,
  type PersonListRow,
  type PersonRow,
  type UpdatePersonInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import { createAuditWriter, type AuditAction } from '../audit/index.js'
import { project, type ScopeContext } from '../iam/index.js'
import type { ListResult, PersonListQuery, PersonService } from './index.js'
import {
  archivePerson,
  findLiveNationalIdHolder,
  insertInternalReferenceIdentifier,
  insertPerson,
  mapPersonRow,
  nextMasterJobNumber,
  readPersonRow,
  readPersonRowOrThrow,
  readScopedPersonRowOrThrow,
  updatePerson,
  type PersonDbRow,
  type PersonPatch,
} from './person.repository.js'
import { searchPersons } from './search.js'

/**
 * `PersonService` — persons and the direct-HR-creation half of §2.2 (P1-T05).
 *
 * Every write is one transaction, joining the ambient one when a caller already
 * opened one (`platform/db/tx.ts`) and opening its own otherwise — the same
 * `inTransaction` pattern `kernel/rules`'s services use, so the person row, its
 * `internal_reference` identifier and its `audit_event` commit or roll back
 * together (AD-7).
 */

/** `super_admin` and the subject himself are the only §2.7 read exemptions. */
async function isSelfRead(ctx: ScopeContext, personId: string): Promise<boolean> {
  const { rows } = await appPool().query<{ person_id: string | null }>(
    'SELECT person_id FROM user_account WHERE id = $1',
    [ctx.principal.userAccountId],
  )
  return rows[0]?.person_id === personId
}

async function shouldAuditPersonRead(ctx: ScopeContext, personId: string): Promise<boolean> {
  if (ctx.principal.roles.includes('super_admin')) return false
  return !(await isSelfRead(ctx, personId))
}

async function auditPersonRead(ctx: ScopeContext, personId: string): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.principal.userAccountId,
    legalEntityId: ctx.principal.legalEntityId,
    actorRole: ctx.principal.roles[0] ?? null,
    realm: ctx.principal.realm,
    entityType: 'person',
    entityId: personId,
    action: 'read',
    before: null,
    after: null,
    reason: null,
    reasonCodeId: null,
    ip: null,
    station: null,
    requestId: null,
  })
}

const UPDATABLE_FIELDS: ReadonlyArray<keyof PersonPatch> = [
  'name_ar',
  'name_en',
  'national_id',
  'passport_no',
  'nationality_id',
  'hire_date',
  'birth_date',
  'gender',
  'ss_registered_wage',
  'ss_enrolled',
  'ss_enrolled_from',
  'ss_number',
  'fingerprint_exempt',
  'phone',
  'notes',
]

async function personNameFor(
  queryable: Pick<Tx, 'query'>,
  personId: string,
): Promise<string> {
  const { rows } = await queryable.query<{ name_ar: string }>(
    'SELECT name_ar FROM person WHERE id = $1',
    [personId],
  )
  return rows[0]?.name_ar ?? 'الشخص'
}

function patchFrom(input: UpdatePersonInput): PersonPatch {
  const patch: PersonPatch = {}
  for (const field of UPDATABLE_FIELDS) {
    const value = (input as Record<string, unknown>)[field]
    if (value !== undefined) (patch as Record<string, unknown>)[field] = value
  }
  return patch
}

/**
 * A sensitive field the caller may not SEE is a field the caller may not WRITE (PD-26).
 * E-2 never sends one — the form holds no value for it — but the endpoint is the boundary,
 * and a masked field written blind would replace a value its author never read.
 */
function assertSensitiveFieldsWritable(input: Record<string, unknown>, ctx: ScopeContext): void {
  const visibility = ctx.fieldVisibility?.['person']
  for (const field of MASKABLE_PERSON_FIELDS) {
    if (input[field] === undefined) continue
    const rule = visibility?.[field] ?? 'visible'
    if (rule === 'visible') continue
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.PermissionDenied,
      status: 403,
      messageAr: 'لا يمكنك تعديل حقل لا تملك صلاحية رؤيته',
      messageEn: `field ${field} is ${rule} for this caller and cannot be written`,
      details: { field },
    })
  }
}

/** `"600"` and `"600.0000"` are the same wage; a NUMERIC's scale is not a change. */
function sameValue(field: string, before: unknown, after: unknown): boolean {
  if (field === 'ss_registered_wage' && typeof before === 'string' && typeof after === 'string') {
    const norm = (v: string) => v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
    return norm(before) === norm(after)
  }
  return (before ?? null) === (after ?? null)
}

/** QA-165 / BR-16: the reasoned fields this patch actually changes. */
function reasonedChanges(patch: PersonPatch, before: PersonDbRow): string[] {
  return REASONED_PERSON_FIELDS.filter(
    (field) => patch[field] !== undefined && !sameValue(field, before[field], patch[field]),
  )
}

export class PgPersonService implements PersonService {
  async list(query: PersonListQuery, ctx: ScopeContext): Promise<ListResult<PersonListRow>> {
    return searchPersons(query, ctx)
  }

  async get(id: string, ctx: ScopeContext): Promise<PersonRow> {
    const row = await readScopedPersonRowOrThrow(appPool(), id, ctx)
    if (await shouldAuditPersonRead(ctx, id)) await auditPersonRead(ctx, id)
    return project('person', mapPersonRow(row, false), ctx) as PersonRow
  }

  async byJobNumber(jobNumber: string, ctx: ScopeContext): Promise<PersonRow> {
    const { rows } = await appPool().query<{ id: string }>(
      'SELECT id FROM person WHERE master_job_number = $1',
      [jobNumber],
    )
    const firstId = rows[0]?.id
    if (!firstId) throw new Error(`person with master job number ${jobNumber} does not exist`)

    // FOLLOWS `merged_into_person_id`, however many merges deep (FR-EMP-5): the number
    // is on paper the client is still holding, so a merged job number is never a 404.
    //
    // The WALK is unscoped and the ANSWER is not, and the split is the point (P1-FIX-05).
    // A redirect has to be followable even when the merged shell falls outside the
    // caller's scope — otherwise a merge inside one site makes the survivor unreachable
    // from another — but the row that comes back is re-read through the scope predicate.
    // `readScopedPersonRow`'s own doc states the rule this once broke: «a scoped list in
    // front of an unscoped GET /persons/{id} is the same leak with one more click before
    // it», and a master job number is printed on the client's own paperwork, so the job
    // number was the click.
    let id = firstId
    let followed = false
    for (let hops = 0; hops < 10; hops += 1) {
      const row = await readPersonRowOrThrow(appPool(), id)
      if (!row.merged_into_person_id) {
        const visible = await readScopedPersonRowOrThrow(appPool(), id, ctx)
        if (await shouldAuditPersonRead(ctx, id)) await auditPersonRead(ctx, id)
        return project('person', mapPersonRow(visible, followed), ctx) as PersonRow
      }
      id = row.merged_into_person_id
      followed = true
    }
    throw new Error(`merge redirect chain from ${firstId} did not terminate`)
  }

  async create(input: CreatePersonInput, ctx: ScopeContext): Promise<PersonRow> {
    assertSensitiveFieldsWritable(input, ctx)
    if (input.national_id !== null) {
      const candidateId = await findLiveNationalIdHolder(appPool(), input.national_id)
      if (candidateId) {
        const holderName = await personNameFor(appPool(), candidateId)
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.DuplicateNationalId,
          status: 409,
          messageAr: `الشخص «${holderName}» لديه الرقم الوطني ${input.national_id} المسجّل مسبقاً`,
          messageEn: `person "${holderName}" already has national id ${input.national_id}`,
          details: { national_id: input.national_id, candidate_person_id: candidateId },
        })
      }
    }

    return inTransaction(async (tx) => {
      const id = ulid()
      const masterJobNumber = await nextMasterJobNumber(tx)

      await insertPerson(tx, {
        id,
        legalEntityId: ctx.principal.legalEntityId,
        nameAr: input.name_ar,
        nameEn: input.name_en,
        nationalId: input.national_id,
        passportNo: input.passport_no,
        nationalityId: input.nationality_id,
        hireDate: input.hire_date,
        birthDate: input.birth_date,
        gender: input.gender,
        // Direct HR creation, same as an approved onboarding draft: a master job
        // number is assigned and the person is on probation, never `draft` — a
        // `draft` person has no job number yet (0103's own comment).
        status: 'probation',
        ssRegisteredWage: input.ss_registered_wage,
        ssEnrolled: input.ss_enrolled,
        ssEnrolledFrom: input.ss_enrolled_from,
        ssNumber: input.ss_number,
        fingerprintExempt: input.fingerprint_exempt,
        phone: input.phone,
        notes: input.notes,
        masterJobNumber,
        createdBy: ctx.principal.userAccountId,
      })

      // §2.2: written in the SAME transaction so the four chains are uniform from
      // the first row.
      await insertInternalReferenceIdentifier(tx, {
        personId: id,
        masterJobNumber,
        validFrom: input.hire_date,
        createdBy: ctx.principal.userAccountId,
      })

      const row = await readPersonRow(tx, id)
      if (!row) throw new Error(`person ${id} vanished after create`)

      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        legalEntityId: ctx.principal.legalEntityId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        entityType: 'person',
        entityId: id,
        action: 'create',
        before: null,
        after: mapPersonRow(row, false),
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return project('person', mapPersonRow(row, false), ctx) as PersonRow
    })
  }

  async update(
    id: string,
    input: UpdatePersonInput,
    ctx: ScopeContext,
    audit?: { action?: AuditAction; reasonCodeId?: string | null },
  ): Promise<PersonRow> {
    return inTransaction(async (tx) => {
      // Scoped, so a write is refused for exactly the rows a read is (P1-FIX-05): an
      // account that cannot see a man may not edit or archive him either, and the
      // `before` snapshot the audit event carries is the one the caller was entitled to.
      const before = await readScopedPersonRowOrThrow(tx, id, ctx)

      if (input.national_id !== undefined && input.national_id !== null && input.national_id !== before.national_id) {
        const candidateId = await findLiveNationalIdHolder(tx, input.national_id)
        if (candidateId && candidateId !== id) {
          const holderName = await personNameFor(tx, candidateId)
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.DuplicateNationalId,
            status: 409,
            messageAr: `الشخص «${holderName}» لديه الرقم الوطني ${input.national_id} المسجّل مسبقاً`,
            messageEn: `person "${holderName}" already has national id ${input.national_id}`,
            details: { national_id: input.national_id, candidate_person_id: candidateId },
          })
        }
      }

      assertSensitiveFieldsWritable(input, ctx)
      const patch = patchFrom(input)
      const reasoned = reasonedChanges(patch, before)
      const reason = input.reason?.trim() ?? ''
      if (reasoned.length > 0 && reason.length < 3) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ReasonRequired,
          status: 422,
          messageAr: 'تعديل بيانات الضمان أو تاريخ التعيين أو الإعفاء من البصمة يؤثر على الرواتب ويتطلب ذكر السبب',
          messageEn: `changing ${reasoned.join(', ')} affects pay and requires a reason (BR-16)`,
          details: { fields: reasoned },
        })
      }

      await updatePerson(tx, id, patch, before.legal_entity_id)
      const after = await readPersonRowOrThrow(tx, id)

      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        legalEntityId: ctx.principal.legalEntityId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        entityType: 'person',
        entityId: id,
        action: audit?.action ?? 'update',
        before: mapPersonRow(before, false),
        after: mapPersonRow(after, false),
        reason: reason.length > 0 ? reason : null,
        reasonCodeId: audit?.reasonCodeId ?? null,
        ip: null,
        station: null,
        requestId: null,
      })

      return project('person', mapPersonRow(after, false), ctx) as PersonRow
    })
  }

  async archive(id: string, reason: string, ctx: ScopeContext): Promise<PersonRow> {
    return inTransaction(async (tx) => {
      const before = await readScopedPersonRowOrThrow(tx, id, ctx)
      await archivePerson(tx, id)
      const after = await readPersonRowOrThrow(tx, id)

      await createAuditWriter().write({
        actorId: ctx.principal.userAccountId,
        legalEntityId: ctx.principal.legalEntityId,
        actorRole: ctx.principal.roles[0] ?? null,
        realm: ctx.principal.realm,
        entityType: 'person',
        entityId: id,
        action: 'archive',
        before: mapPersonRow(before, false),
        after: mapPersonRow(after, false),
        reason,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return project('person', mapPersonRow(after, false), ctx) as PersonRow
    })
  }
}
