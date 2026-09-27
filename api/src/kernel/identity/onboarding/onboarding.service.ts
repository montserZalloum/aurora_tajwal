import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type CreateOnboardingInput,
  type OcrSuggestions,
  type OnboardingDraft,
  type OnboardingListQuery,
  type PersonDocument,
  type RejectOnboardingInput,
  type UpdateOnboardingInput,
  type UploadDocumentInput,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import {
  findLiveNationalIdHolder,
  insertInternalReferenceIdentifier,
  mapPersonRow,
  nextMasterJobNumber,
  readPersonRowOrThrow,
  updatePerson,
  type PersonPatch,
  type Queryable,
} from '../person.repository.js'
import { mapPersonDocument, readDocumentRowOrThrow, setDocumentOcrFields } from './document.repository.js'
import { writePersonDocument } from './document.service.js'
import type {
  ObjectStore,
  OcrAssist,
  OnboardingApproval,
  OnboardingService,
  UploadedFile,
} from './index.js'
import { auditAs } from './onboarding.audit.js'
import { requireReason, wrongState } from './onboarding.errors.js'
import { onboardingSubmittedHooks } from './onboarding-hooks.js'
import {
  approveDraft,
  insertDraftPerson,
  insertOnboardingDraft,
  listDraftRows,
  lockDraftRow,
  mapOnboardingDraft,
  promoteDraftPerson,
  readDraftRowOrThrow,
  rejectDraft,
  setDraftOcrSuggestions,
  submitDraft,
  updateDraftSite,
} from './onboarding.repository.js'

/**
 * `OnboardingService` — E-7, field onboarding (P1-T10a, `FR-EMP-8`, spec §1.3 and §2.4).
 *
 * The draft is a HANDOVER between two people who never meet: a site engineer stands in
 * the field with a tablet and photographs a man's identity document, and HR sits at a
 * desk and decides whether that man becomes an employee. Everything below is one of the
 * three things that must survive that handover.
 *
 * **A person enters at `draft` and stays there until a human says otherwise.** `create()`
 * writes `onboarding_draft` and `person(status = 'draft')` in one transaction, with NO
 * master job number; the 0106 trigger refuses an `employment_contract` for him and phase 5
 * will refuse to pay him. `approve()` is the only thing in this file that moves either —
 * and it is HR's act, on a document HR has read. Nothing on this path promotes a person as
 * a side effect of anything else, because a service that promoted a man in order to make
 * some other write succeed would have made FR-EMP-8 unenforceable from inside.
 *
 * **A job number a machine could name is a job number two people can hold.** It is
 * assigned inside the approving transaction, together with the matching
 * `internal_reference` chain (§2.2), and it is never a payload field.
 *
 * **OCR fills a form; it does not write a person.** `ocr()` stores what the provider read
 * on the draft and on the document it was read FROM, and writes not one person column.
 * The engineer's corrections arrive through `update()`.
 *
 * Reads and writes are keyed on an ACTOR ID rather than a `ScopeContext` — `./index.ts`
 * fixes that signature, and the scope predicate for the HTTP paths lives in
 * `onboarding.controller.ts`, which resolves the caller's person through the same scoped
 * reader `GET /persons/{id}` uses.
 */

/** Fields of the draft's PERSON the engineer may correct after OCR. */
const PERSON_FIELDS = [
  'name_ar',
  'name_en',
  'national_id',
  'passport_no',
  'nationality_id',
  'hire_date',
  'birth_date',
  'phone',
] as const satisfies ReadonlyArray<keyof PersonPatch>

function personPatchFrom(input: UpdateOnboardingInput): PersonPatch {
  const patch: PersonPatch = {}
  for (const field of PERSON_FIELDS) {
    const value = (input as Record<string, unknown>)[field]
    if (value !== undefined) (patch as Record<string, unknown>)[field] = value
  }
  return patch
}

/**
 * The same 409 `POST /persons` raises, checked on the onboarding path too. It OFFERS the
 * live holder's id and never merges: two records sharing a national id are evidence, and
 * a machine may present evidence and may not reach a verdict (INV-8, case A5).
 */
async function assertNationalIdIsFree(
  queryable: Queryable,
  nationalId: string,
  exceptPersonId?: string,
): Promise<void> {
  const holder = await findLiveNationalIdHolder(queryable, nationalId)
  if (!holder || holder === exceptPersonId) return
  const { rows } = await queryable.query<{ name_ar: string }>(
    'SELECT name_ar FROM person WHERE id = $1',
    [holder],
  )
  const holderName = rows[0]?.name_ar ?? 'الشخص'
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.DuplicateNationalId,
    status: 409,
    messageAr: `الشخص «${holderName}» لديه الرقم الوطني ${nationalId} المسجّل مسبقاً`,
    messageEn: `person "${holderName}" already has national id ${nationalId}`,
    details: { national_id: nationalId, candidate_person_id: holder },
  })
}

export class PgOnboardingService implements OnboardingService {
  constructor(private readonly deps: { objects: ObjectStore; ocr: OcrAssist }) {}

  async list(
    query: OnboardingListQuery,
  ): Promise<{ rows: OnboardingDraft[]; total_row_count: number }> {
    const { rows, total } = await listDraftRows(appPool(), query, {
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
    })
    return { rows: rows.map(mapOnboardingDraft), total_row_count: total }
  }

  async get(id: string): Promise<OnboardingDraft> {
    return mapOnboardingDraft(await readDraftRowOrThrow(appPool(), id))
  }

  async create(input: CreateOnboardingInput, by: string): Promise<OnboardingDraft> {
    if (input.national_id !== null) await assertNationalIdIsFree(appPool(), input.national_id)

    return inTransaction(async (tx: Tx) => {
      const personId = ulid()
      // The person and the draft, in ONE transaction. A draft row pointing at no person
      // is a queue entry nobody can open; a draft person with no draft is a man in the
      // register that no screen will ever show to HR.
      await insertDraftPerson(tx, {
        id: personId,
        nameAr: input.name_ar,
        nameEn: input.name_en,
        nationalId: input.national_id,
        passportNo: input.passport_no,
        nationalityId: input.nationality_id,
        // Required although almost nothing else is (case A10: the Tadamon sheets kept
        // hire dates INSIDE the name string, so end of service could not be computed for
        // anybody, and a column that is sometimes absent becomes a column that is parsed
        // out of a name).
        hireDate: input.hire_date,
        birthDate: input.birth_date,
        phone: input.phone,
        createdBy: by,
      })

      const id = ulid()
      await insertOnboardingDraft(tx, {
        id,
        personId,
        siteId: input.site_id,
        submittedBy: by,
      })

      const draft = mapOnboardingDraft(await readDraftRowOrThrow(tx, id))
      await auditAs(tx, by, {
        entityType: 'onboarding_draft',
        entityId: id,
        action: 'create',
        before: null,
        after: draft,
      })
      return draft
    })
  }

  async update(
    id: string,
    input: UpdateOnboardingInput,
    by: string,
  ): Promise<OnboardingDraft> {
    return inTransaction(async (tx) => {
      const row = await lockDraftRow(tx, id)
      // Once HR has approved him he is an employee, and his record is edited through
      // `PUT /persons/{id}` with that path's scope predicate and field projection. An
      // approved draft that still accepted person edits would be a second, unscoped door
      // into the same row.
      if (row.status === 'approved') {
        throw wrongState({
          entity: 'onboarding draft',
          id,
          action: 'update',
          status: row.status,
          expected: ['in_progress', 'submitted', 'rejected'],
        })
      }

      const before = mapOnboardingDraft(row)
      if (input.national_id !== undefined && input.national_id !== null) {
        await assertNationalIdIsFree(tx, input.national_id, row.person_id)
      }

      const patch = personPatchFrom(input)
      if (Object.keys(patch).length > 0) await updatePerson(tx, row.person_id, patch, row.legal_entity_id)
      if (input.site_id !== undefined) await updateDraftSite(tx, id, input.site_id)

      const after = mapOnboardingDraft(await readDraftRowOrThrow(tx, id))
      const person = mapPersonRow(await readPersonRowOrThrow(tx, row.person_id), false)
      await auditAs(tx, by, {
        entityType: 'onboarding_draft',
        entityId: id,
        action: 'update',
        before,
        after: { ...after, person },
      })
      return after
    })
  }

  async uploadDocument(
    id: string,
    input: UploadDocumentInput,
    file: UploadedFile,
    by: string,
  ): Promise<PersonDocument> {
    // The row hangs off the draft's PERSON, not off the draft: the documents survive
    // approval without being moved, which is why the same photograph is still on the
    // man's E-2 file two years later.
    const draft = await readDraftRowOrThrow(appPool(), id)
    return writePersonDocument(this.deps, draft.person_id, input, file, by)
  }

  async ocr(id: string, documentId: string, by: string): Promise<OcrSuggestions> {
    return inTransaction(async (tx) => {
      const draft = await lockDraftRow(tx, id)
      const document = await readDocumentRowOrThrow(tx, documentId)
      if (document.person_id !== draft.person_id) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.ValidationFailed,
          status: 422,
          messageAr: 'الوثيقة لا تخص هذه المسودة',
          messageEn: `document ${documentId} belongs to another person, not to draft ${id}`,
          details: { draft_id: id, document_id: documentId },
        })
      }

      const suggestions = await this.deps.ocr.suggest(mapPersonDocument(document))

      // Stored on the DRAFT (the form the engineer is filling) and on the DOCUMENT (what
      // was read off this particular photograph). Not one person column is written from
      // either: the corrections come back through `update()`, with a human behind them.
      await setDraftOcrSuggestions(tx, id, suggestions)
      await setDocumentOcrFields(tx, documentId, suggestions)

      await auditAs(tx, by, {
        entityType: 'onboarding_draft',
        entityId: id,
        action: 'update',
        before: { ocr_suggestions: draft.ocr_suggestions },
        after: { ocr_suggestions: suggestions },
      })
      return suggestions
    })
  }

  async submit(id: string, by: string): Promise<OnboardingDraft> {
    return inTransaction(async (tx) => {
      const row = await lockDraftRow(tx, id)
      // A rejected draft may be resubmitted — that is the whole point of telling the
      // engineer what to re-photograph. An approved one may not: he is already employed.
      if (row.status !== 'in_progress' && row.status !== 'rejected') {
        throw wrongState({
          entity: 'onboarding draft',
          id,
          action: 'submit',
          status: row.status,
          expected: ['in_progress', 'rejected'],
        })
      }
      const before = mapOnboardingDraft(row)
      await submitDraft(tx, id, by)
      const after = mapOnboardingDraft(await readDraftRowOrThrow(tx, id))
      await auditAs(tx, by, {
        entityType: 'onboarding_draft',
        entityId: id,
        action: 'update',
        before,
        after,
      })
      // The handover's other half: the draft is now waiting for HR, and the
      // notification centre is told so on THIS transaction — a consumer that
      // throws rolls the submit back (hooks.ts's own contract), so a submit can
      // never commit without its alert. The arrow is registered by the workflow
      // module at boot; identity owns the hook point only (CONVENTIONS §1).
      await onboardingSubmittedHooks.run({ tx, draft: after, actorUserAccountId: by })
      return after
    })
  }

  async approve(id: string, by: string): Promise<OnboardingApproval> {
    return inTransaction(async (tx) => {
      const row = await lockDraftRow(tx, id)
      if (row.status !== 'submitted') {
        throw wrongState({
          entity: 'onboarding draft',
          id,
          action: 'approve',
          status: row.status,
          expected: ['submitted'],
        })
      }
      const before = mapOnboardingDraft(row)
      const person = await readPersonRowOrThrow(tx, row.person_id)

      // Assigned HERE, inside the transaction that flips him to `probation` and writes
      // the identifier chain — never chosen by a caller, never reused, never edited
      // (spec §2.2).
      const masterJobNumber = await nextMasterJobNumber(tx)
      await promoteDraftPerson(tx, row.person_id, masterJobNumber)
      await insertInternalReferenceIdentifier(tx, {
        personId: row.person_id,
        masterJobNumber,
        // The chain starts the day he was hired, not the day HR got to the queue: a
        // punch from his first week has to resolve.
        validFrom: person.hire_date,
        createdBy: by,
      })
      await approveDraft(tx, id, by)

      const draft = mapOnboardingDraft(await readDraftRowOrThrow(tx, id))
      const promoted = mapPersonRow(await readPersonRowOrThrow(tx, row.person_id), false)
      await auditAs(tx, by, {
        entityType: 'onboarding_draft',
        entityId: id,
        action: 'approve',
        before: { draft: before, person: mapPersonRow(person, false) },
        after: { draft, person: promoted },
      })

      return { draft, personId: row.person_id, personNameAr: person.name_ar, masterJobNumber }
    })
  }

  async reject(
    id: string,
    input: RejectOnboardingInput,
    by: string,
  ): Promise<OnboardingDraft> {
    // Checked BEFORE the transaction opens, so a refused rejection is not a rejection:
    // «مرفوض» sends the engineer nothing, «الصورة غير واضحة» sends him back to the man
    // (§5.8, PD-44). `onboarding_draft_rejection_has_reason` says the same thing again in
    // the schema, for the write path that forgets to ask.
    const reason = requireReason('onboarding.reject', input.reason, { draft_id: id })

    return inTransaction(async (tx) => {
      const row = await lockDraftRow(tx, id)
      if (row.status !== 'submitted') {
        throw wrongState({
          entity: 'onboarding draft',
          id,
          action: 'reject',
          status: row.status,
          expected: ['submitted'],
        })
      }
      const before = mapOnboardingDraft(row)
      await rejectDraft(tx, id, by, reason)
      const after = mapOnboardingDraft(await readDraftRowOrThrow(tx, id))
      await auditAs(tx, by, {
        entityType: 'onboarding_draft',
        entityId: id,
        action: 'reject',
        before,
        after,
        reason,
      })
      return after
    })
  }
}
