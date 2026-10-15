import {
  DOMAIN_ERROR_CODES,
  DomainError,
  MOBILIZATION_MAX_BACKDATE_DAYS,
  MOBILIZATION_PAY_RATE_KIND,
  PAY_RATE_KIND_LABEL_AR,
  overtimeEligibilityAllowed,
  requiredPayRateKind,
  type AttendanceType,
  type CommitMobilizationBatchInput,
  type CreateMobilizationBatchInput,
  type FieldError,
  type MobilizationCommitResult,
  type MobilizationCommitRow,
  type MobilizationPreview,
  type MobilizationRow,
  type MobilizationRowPreview,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { appPool } from '../../../platform/db/pool.js'
import { inTransaction, type Tx } from '../../../platform/db/tx.js'
import type { BusinessDate } from '../../../platform/time.js'
import { createAuditWriter } from '../../audit/index.js'
import type { ScopeContext } from '../../iam/index.js'
import { createContractService, createPersonService } from '../index.js'
import type { MobilizationService } from './index.js'
import {
  countOutcomes,
  decideRows,
  idDocumentsIn,
  jobTitleIdsIn,
  previewHash,
  snapshotOf,
  startDateOf,
  type PopulationSnapshot,
} from './mobilization.preview.js'
import {
  insertBatch,
  insertContractTagMemberships,
  insertRows,
  markBatchCommitted,
  markRowsApplied,
  readBackdateFloor,
  readBatch,
  readBatchForUpdate,
  readBatchRows,
  readDefaultLegalEntityId,
  readKnownJobTitleIds,
  readNationalIdIdentifierOwners,
  readPopulation,
  readReadinessTagIds,
  type MobilizationBatchDbRow,
  type MobilizationRowDbRow,
  type Queryable,
  type StoredPreview,
} from './mobilization.repository.js'

/**
 * `MobilizationService` — E-8, «كشف المباشرات» (P1-T10b, spec §1.3 and §2.4, FR-EMP-8,
 * CONVENTIONS §4, case A6, PD-41, PD-42).
 *
 * Two calls and a hash between them, and the hash is the whole design.
 *
 * `create` computes the preview SERVER-SIDE, stores it on the batch with its hash, and
 * creates nobody. `commit` re-computes the same decisions against the population as it
 * stands NOW, and applies the batch only if that recomputation still hashes to what the
 * operator was shown. Three states are therefore 409 `PreviewStale` and write nothing:
 *
 *   a hash the server never issued          — the body did not come from a preview of this
 *                                             batch at all.
 *   a hash whose population has moved       — somebody created one of these people while
 *                                             the screen was open, so a row that was
 *                                             `new_person` is now `matched_existing` and
 *                                             committing the old preview would file him twice.
 *   a second commit of an applied batch     — `previewed` is the only state a commit may
 *                                             start from; a retry after a dropped
 *                                             connection must not double a crew.
 *
 * Case A6 is the argument for every line of it: the shutdown sheet went in as 456 rows of
 * which 452 were real men, the four spelling variants were found by hand months later in
 * an advances aggregation, and by then eleven pairs had been merged by somebody reading
 * names off a screen. A bulk action that applies something other than what was previewed
 * is worse than one that fails, because 456 rows is more than anybody re-reads.
 *
 * **Nothing here writes a `person` or an `employment_contract` itself.** Commit goes
 * through the landed `PersonService.create` and `ContractService.create`, and that is a
 * refusal rather than a convenience: two write paths to `employment_contract` are two
 * places for the primary flag, the same-post overlap refusal, the 0106 draft-person
 * trigger and the audit event to disagree, and the one that a bulk import uses is the one
 * nobody watches. It costs a handful of queries per row and it buys the guarantee that a
 * man mobilized in a batch of 452 is indistinguishable, afterwards, from a man HR typed in.
 */

/** 409, the shared code (PD-40). `details.batch_id` is what E-8 re-opens the batch on. */
function previewStale(batchId: string, why: string, messageAr: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.PreviewStale,
    status: 409,
    messageAr,
    messageEn: `the preview of mobilization batch ${batchId} is stale: ${why}`,
    details: { batch_id: batchId, reason: why },
  })
}

function validationFailed(fields: readonly FieldError[], messageEn: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr: 'فشل التحقق من صحة كشف المباشرات',
    messageEn,
    details: { fields: [...fields] },
  })
}

/**
 * A mobilization sheet carries ONE rate column and §2.4 says what it means: a DAILY
 * rate. The client's rule of 21 Sep says a شهري man is priced per month, and a شفتات
 * man carries a monthly salary too (E2E-006) — so a batch declared شهري or شفتات is a
 * sheet of daily numbers about to be written as monthly ones, and the man's pay would be
 * off by the length of a month.
 *
 * Neither available answer is «store it anyway». Re-denominating the column silently
 * multiplies a wage; storing it per day writes the pair the client says cannot exist. So
 * the batch is refused, and refused at PREVIEW — the reason `no_pay_rate` gives for
 * living in the preview vocabulary (CONVENTIONS §4) applies unchanged here: an operator
 * who approved 456 outcomes must not meet a different answer at commit.
 *
 * `مقطوع` passes. The client has not ruled its unit, `requiredPayRateKind` returns
 * `undefined` for it, and a lump-sum batch keeps writing `MOBILIZATION_PAY_RATE_KIND`
 * exactly as it did before this rule existed.
 */
function assertSheetDenomination(attendanceType: AttendanceType): void {
  const required = requiredPayRateKind(attendanceType)
  if (required === undefined || required === MOBILIZATION_PAY_RATE_KIND) return
  throw validationFailed(
    [
      {
        path: 'attendance_type',
        code: 'sheet_rate_denomination_mismatch',
        message_ar:
          `كشف المباشرات يحمل أجراً يومياً، وعقد «${attendanceType}» يُسعَّر لكل ` +
          `${PAY_RATE_KIND_LABEL_AR[required]} — لا يمكن مباشرة هذا الكشف بهذا نوع الدوام`,
        message_en:
          `a mobilization sheet carries a daily rate, but a ${attendanceType} contract is ` +
          `priced per ${required}; mobilize this crew with a يوميات batch or capture the ` +
          `contracts on E-3`,
      },
    ],
    `mobilization batch attendance type ${attendanceType} requires a ${required} rate, ` +
      `and the sheet's rate column is ${MOBILIZATION_PAY_RATE_KIND}`,
  )
}

function notFound(batchId: string): Error {
  // The same sentence `person.repository.ts` and `contract.repository.ts` throw, because
  // `mobilization.controller.ts` maps it to a 404 by exactly that substring.
  return new Error(`mobilization batch ${batchId} does not exist`)
}

/**
 * `mobilization_row`'s primary key is `(batch_id, row_no)` — the OPERATOR's own row number,
 * so a commit cannot renumber the sheet it was given. A pasted sheet that repeats a row
 * number would hit that key as a raw 23505 somewhere inside the insert; refused here
 * instead, with the number named, before anything is written.
 */
function assertUniqueRowNumbers(rows: readonly MobilizationRow[]): void {
  const seen = new Set<number>()
  const repeated = new Set<number>()
  for (const row of rows) {
    if (seen.has(row.row_no)) repeated.add(row.row_no)
    seen.add(row.row_no)
  }
  if (repeated.size === 0) return
  const numbers = [...repeated].toSorted((a, b) => a - b)
  throw validationFailed(
    [
      {
        path: 'rows',
        code: 'duplicate_row_no',
        message_ar: `رقم السطر مكرر في الكشف: ${numbers.join('، ')}`,
        message_en: `row numbers repeat within the sheet: ${numbers.join(', ')}`,
      },
    ],
    `row numbers repeat within the sheet (${numbers.join(', ')}); the commit diff is keyed on them`,
  )
}

/**
 * Everything the four outcomes are decided against, read in four queries whatever the
 * sheet's size. A6 is 456 rows, and a population lookup per row is the difference between
 * a preview an operator waits for and one he abandons.
 *
 * Awaited one after another rather than through `Promise.all`: the four run on the SAME
 * connection — commit's are inside its transaction — and pg queues concurrent queries on
 * one client with a deprecation warning today and an error in pg@9. Four sequential round
 * trips is the cost, and it is paid once per batch rather than once per row.
 */
async function loadSnapshot(
  queryable: Queryable,
  rows: readonly MobilizationRow[],
  asOf: BusinessDate,
): Promise<PopulationSnapshot> {
  const documents = idDocumentsIn(rows)
  const people = await readPopulation(queryable, documents)
  const identifierOwners = await readNationalIdIdentifierOwners(
    queryable,
    documents.nationalIds,
    asOf,
  )
  const knownJobTitleIds = await readKnownJobTitleIds(queryable, jobTitleIdsIn(rows))
  const backdateFloor = await readBackdateFloor(queryable, asOf, MOBILIZATION_MAX_BACKDATE_DAYS)
  return snapshotOf({ people, identifierOwners, knownJobTitleIds, backdateFloor, asOf })
}

/**
 * The `ScopeContext` commit hands to `PersonService` and `ContractService`.
 *
 * `MobilizationService.commit` takes an actor STRING and not a context — the interface in
 * `./index.ts` is fixed and this lane does not edit it — so the context is assembled here
 * from the actor and the default legal entity. It is honest about what it is: the estate,
 * as-of the date the preview was computed, with no field-visibility map, which projects
 * every field as visible (PD-25) for rows that never leave this service anyway.
 *
 * What it does NOT do is widen anybody's reach. The route is guarded by
 * `identity.mobilization.commit`, which the matrix grants to `hr` alone, and the batch's
 * posting was fixed when the preview was created. Reported to the orchestrator as a
 * candidate for a signature that carries the caller's own context instead.
 */
async function commitContext(tx: Tx, by: string, asOf: BusinessDate): Promise<ScopeContext> {
  const legalEntityId = await readDefaultLegalEntityId(tx)
  return {
    principal: {
      userAccountId: by,
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

/**
 * `mobilization_batch.preview`, checked to be the shape this service writes.
 *
 * Only `create` writes that column in production, so a batch whose jsonb has no `rows` or
 * no `as_of` was written by something else — today, `mobilizationBatchFixture()`, which
 * stores a counts-only stub. Said out loud here rather than left to fail as «cannot read
 * length of undefined» three frames down, and never defaulted to an empty preview: a
 * batch that reports nought rows is a batch somebody commits believing it is empty.
 */
function storedPreviewOf(batch: MobilizationBatchDbRow): StoredPreview {
  const stored = batch.preview as Partial<StoredPreview> | null
  if (!stored || !Array.isArray(stored.rows) || !stored.as_of || !stored.attendance_type) {
    throw new Error(
      `mobilization batch ${batch.id} carries no previewed rows; it was not created by ` +
        'MobilizationService.create',
    )
  }
  return { as_of: stored.as_of, attendance_type: stored.attendance_type, rows: stored.rows }
}

/** The preview as it is read back off the batch — `status` from the COLUMN, never the jsonb. */
function previewOf(batch: MobilizationBatchDbRow): MobilizationPreview {
  const { rows, attendance_type: attendanceType } = storedPreviewOf(batch)
  return {
    batch_id: batch.id,
    site_id: batch.site_id,
    work_package_id: batch.work_package_id,
    department_id: batch.department_id,
    attendance_type: attendanceType,
    status: batch.status,
    rows,
    counts: countOutcomes(rows),
    total_row_count: rows.length,
    preview_hash: batch.preview_hash,
  }
}

/** `duplicate_candidate` and `invalid` are never committed (A6: 452 committed, 4 left). */
function isCommittable(outcome: MobilizationRowDbRow['outcome']): boolean {
  return outcome === 'new_person' || outcome === 'matched_existing'
}

export class PgMobilizationService implements MobilizationService {
  async create(
    input: CreateMobilizationBatchInput,
    by: string,
    asOf: BusinessDate,
  ): Promise<MobilizationPreview> {
    assertUniqueRowNumbers(input.rows)
    assertSheetDenomination(input.attendance_type)

    return inTransaction(async (tx) => {
      const snapshot = await loadSnapshot(tx, input.rows, asOf)
      const rows = decideRows(input.rows, snapshot)
      const batchId = ulid()
      const hash = previewHash({
        batchId,
        siteId: input.site_id,
        departmentId: input.department_id,
        workPackageId: input.work_package_id,
        attendanceType: input.attendance_type,
        asOf,
        rows,
      })

      // The as-of and the attendance type live in the jsonb because `mobilization_batch`
      // has no column for either (0104), and commit needs both: the first so the 60-day
      // window is measured from the day the OPERATOR saw, the second because it is the
      // batch default copied onto every contract.
      const stored: StoredPreview = { as_of: asOf, attendance_type: input.attendance_type, rows }

      await insertBatch(tx, {
        id: batchId,
        siteId: input.site_id,
        workPackageId: input.work_package_id,
        departmentId: input.department_id,
        submittedBy: by,
        preview: stored,
        previewHash: hash,
      })
      await insertRows(tx, batchId, rows)

      return {
        batch_id: batchId,
        site_id: input.site_id,
        work_package_id: input.work_package_id,
        department_id: input.department_id,
        attendance_type: input.attendance_type,
        status: 'previewed',
        rows,
        counts: countOutcomes(rows),
        total_row_count: rows.length,
        preview_hash: hash,
      }
    })
  }

  async get(batchId: string): Promise<MobilizationPreview> {
    const batch = await readBatch(appPool(), batchId)
    if (!batch) throw notFound(batchId)
    // The STORED preview, not a fresh one. E-8 reopens a batch on a tablet that went
    // offline mid-review: a re-read that recomputed would hand back a hash the operator
    // never approved, and one that recomputed silently would show a screen nobody did.
    return previewOf(batch)
  }

  async commit(
    batchId: string,
    input: CommitMobilizationBatchInput,
    by: string,
  ): Promise<MobilizationCommitResult> {
    return inTransaction(async (tx) => {
      // FOR UPDATE: two operators pressing «تثبيت» on one batch is the retry-after-a-
      // dropped-connection case, and without the lock both would pass the status check.
      const batch = await readBatchForUpdate(tx, batchId)
      if (!batch) throw notFound(batchId)

      if (batch.status !== 'previewed') {
        throw previewStale(
          batchId,
          `the batch is already ${batch.status}`,
          'تم تثبيت هذا الكشف مسبقاً',
        )
      }
      if (input.preview_hash !== batch.preview_hash) {
        throw previewStale(
          batchId,
          'the hash does not match the preview stored on the batch',
          'المعاينة التي تم اعتمادها لم تعد مطابقة — راجع الكشف من جديد',
        )
      }

      const stored = storedPreviewOf(batch)
      // Again at commit, for a batch previewed before the rule existed: the stored
      // preview is replayed here, not rebuilt, so `create()`'s guard never ran on it.
      assertSheetDenomination(stored.attendance_type)
      const rows = await readBatchRows(tx, batchId)

      // The population as it stands NOW, decided again with the SAME as-of. If the answer
      // still hashes to what the operator approved, nothing that matters has moved; if it
      // does not, somebody created, archived, renamed or merged one of these people while
      // the screen was open and the operator has to look again.
      const snapshot = await loadSnapshot(tx, rows, stored.as_of)
      const recomputed = decideRows(rows, snapshot)
      const recomputedHash = previewHash({
        batchId,
        siteId: batch.site_id,
        departmentId: batch.department_id,
        workPackageId: batch.work_package_id,
        attendanceType: stored.attendance_type,
        asOf: stored.as_of,
        rows: recomputed,
      })
      if (recomputedHash !== batch.preview_hash) {
        throw previewStale(
          batchId,
          'the population moved since the preview was computed',
          'تغيّرت البيانات بعد المعاينة — راجع الكشف من جديد',
        )
      }

      // BEFORE the first write. Everything a committable row needs and the preview could
      // not refuse it for is checked here, in one pass, so a sheet that cannot be applied
      // is refused with nothing applied — rather than half a crew created and a throw.
      assertRowsApplicable(rows)

      const ctx = await commitContext(tx, by, stored.as_of)
      const persons = createPersonService()
      const contracts = createContractService()
      const readinessTags = await readReadinessTagIds(tx, ctx.principal.legalEntityId)

      const resultRows: MobilizationCommitRow[] = []
      const applied: Array<{
        row_no: number
        person_id: string
        person_name_ar: string
        contract_id: string
      }> = []
      const memberships: Array<{
        id: string
        tagId: string
        contractId: string
        validFrom: string
        grantedBy: string
      }> = []

      for (const row of rows) {
        if (!isCommittable(row.outcome)) {
          // A6's four. They stay on the batch with their `candidate_person_id` for a human
          // to settle — a row that vanished on commit is a duplicate nobody is shown again.
          resultRows.push({
            row_no: row.row_no,
            outcome: row.outcome,
            committed: false,
            person_id: null,
            person_name_ar: null,
            contract_id: null,
          })
          continue
        }

        const startDate = startDateOf(row, snapshot)
        const personId =
          row.outcome === 'new_person'
            ? await createMobilizedPerson(persons, row, startDate, ctx)
            : requireMatchedPerson(row)

        const written = await contracts.create(
          personId,
          {
            // Site, department and work package come from the BATCH, never from the row: a
            // mobilization sheet is one crew arriving at one place, and per-row copies are
            // 456 chances to mistype a site.
            site_id: batch.site_id,
            department_id: batch.department_id,
            work_package_id: batch.work_package_id,
            job_title_id: requireJobTitle(row),
            grade_id: row.grade_id,
            contract_type_id: null,
            attendance_type: stored.attendance_type,
            effective_from: startDate,
            effective_to: null,
            // §2.4: the sheet's daily rate, denominated per day. A decimal STRING from the
            // column to `employment_contract.pay_rate` — nothing here parses or rounds it.
            pay_rate_kind: MOBILIZATION_PAY_RATE_KIND,
            pay_rate: requireDailyRate(row),
            billing_title_id: null,
            billing_rate: null,
            // Was an unconditional `true`. مقطوع is never eligible (client, 21 Sep), and
            // `ContractService.create` now refuses the pair — so a مقطوع batch that kept
            // sending `true` would fail at commit with the preview already approved.
            overtime_eligible: overtimeEligibilityAllowed(stored.attendance_type),
            // A man this batch created holds exactly one contract, so it is his primary and
            // `person.primary_contract_id` has a target (FR-EMP-15 step 4). A man who was
            // already on the books keeps whichever contract he had already made primary —
            // moving it is `POST /contracts/{id}/set-primary`, a decision with an audit row.
            is_primary: row.outcome === 'new_person',
            pay_model_override_id: null,
            device_work_code: row.device_work_code,
          },
          ctx,
        )

        const contractId = written.contract.id
        const personNameAr =
          written.contract.person_name_ar ??
          row.person_name_ar ??
          (row.outcome === 'new_person' ? row.name_ar : null)
        if (personNameAr === null) {
          throw new Error(`mobilization row ${row.batch_id}/${row.row_no} has no person name`)
        }
        applied.push({
          row_no: row.row_no,
          person_id: personId,
          person_name_ar: personNameAr,
          contract_id: contractId,
        })
        resultRows.push({
          row_no: row.row_no,
          outcome: row.outcome,
          committed: true,
          person_id: personId,
          person_name_ar: personNameAr,
          contract_id: contractId,
        })

        for (const [gate, tagId] of readinessTags) {
          if (!row.readiness[gate]) continue
          memberships.push({
            id: ulid(),
            tagId,
            contractId,
            validFrom: startDate,
            grantedBy: by,
          })
        }
      }

      await markRowsApplied(tx, batchId, applied)
      await insertContractTagMemberships(tx, memberships)

      // The stored preview gains what commit filled in — `mobilizationRowPreviewSchema`
      // says `person_id` is set «on every row once the batch is committed» and
      // `contract_id` is «filled by commit only», and `GET /mobilization/batches/{id}` is
      // what E-8 renders the per-row outcome badges from afterwards. The OUTCOMES are
      // untouched: commit applies them and never revises one.
      const appliedByRow = new Map(applied.map((row) => [row.row_no, row]))
      const committedRows: MobilizationRowPreview[] = []
      for (const row of stored.rows) {
        const written = appliedByRow.get(row.row_no)
        committedRows.push(
          written
            ? {
                ...row,
                person_id: written.person_id,
                person_name_ar: written.person_name_ar,
                contract_id: written.contract_id,
              }
            : row,
        )
      }
      const committedPreview: StoredPreview = { ...stored, rows: committedRows }

      const counts = countOutcomes(rows)
      await markBatchCommitted(tx, batchId, by, committedPreview)

      // One event for the batch, not one per row: 452 audit rows saying «import» would bury
      // the 904 the person and contract writes already left, each of which names its own man.
      const { rows: sites } = await tx.query<{ legal_entity_id: string }>(
        'SELECT legal_entity_id FROM site WHERE id = $1', [batch.site_id],
      )
      if (!sites[0]) throw new Error(`site ${batch.site_id} does not exist`)
      await createAuditWriter().write({
        legalEntityId: sites[0].legal_entity_id,
        actorId: by,
        actorRole: null,
        realm: 'staff',
        entityType: 'mobilization_batch',
        entityId: batchId,
        action: 'import',
        before: null,
        after: { counts, committed_rows: applied.length, preview_hash: batch.preview_hash },
        reason: null,
        reasonCodeId: null,
        ip: null,
        station: null,
        requestId: null,
      })

      return {
        batch_id: batchId,
        preview_hash: batch.preview_hash,
        rows: resultRows,
        counts,
        total_row_count: rows.length,
      }
    })
  }
}

/**
 * Through `PersonService.create`, which assigns the master job number, sets `probation`
 * and writes the `internal_reference` chain in the same transaction (spec §2.2, §2.4).
 *
 * `probation` and never `active`: HR approval, not a bulk paste, is what makes a man
 * active — and never `draft` either, because 0106's trigger refuses a contract to a draft
 * and this batch gives him one.
 *
 * `hire_date` is the row's start date. FR-MIG-2 and case A10: end of service cannot be
 * computed without it, and a column that is sometimes absent becomes a column somebody
 * parses out of a name.
 */
async function createMobilizedPerson(
  persons: ReturnType<typeof createPersonService>,
  row: MobilizationRowDbRow,
  startDate: BusinessDate,
  ctx: ScopeContext,
): Promise<string> {
  const person = await persons.create(
    {
      name_ar: row.name_ar,
      name_en: null,
      national_id: row.national_id,
      passport_no: row.id_or_passport,
      nationality_id: null,
      hire_date: startDate,
      birth_date: null,
      gender: null,
      ss_registered_wage: null,
      ss_enrolled: false,
      ss_enrolled_from: null,
      ss_number: null,
      fingerprint_exempt: false,
      phone: null,
      // The sheet's note is about the ROW — «معدات ناقصة», «وصل متأخراً» — and it already
      // lives on `mobilization_row.notes`. Copying it onto the person would make a remark
      // about one morning part of a man's permanent file.
      notes: null,
    },
    ctx,
  )
  return person.id
}

/**
 * The row's `person_id`, which the PREVIEW wrote when it decided `matched_existing`. The
 * outcome and the id were hashed together and the hash has already been re-verified, so a
 * missing one here is a corrupted row rather than a stale preview — hence a plain throw
 * and not a domain refusal.
 */
function requireMatchedPerson(row: MobilizationRowDbRow): string {
  if (row.person_id) return row.person_id
  throw new Error(
    `mobilization row ${row.batch_id}/${row.row_no} is matched_existing with no person_id`,
  )
}

function requireJobTitle(row: MobilizationRowDbRow): string {
  if (row.job_title_id) return row.job_title_id
  throw new Error(
    `mobilization row ${row.batch_id}/${row.row_no} is committable with no job title`,
  )
}

function requireDailyRate(row: MobilizationRowDbRow): string {
  if (row.daily_rate) return row.daily_rate
  throw new Error(`mobilization row ${row.batch_id}/${row.row_no} is committable with no rate`)
}

/**
 * The one thing a committable row can be missing that the preview has no vocabulary to
 * refuse it for: a daily rate.
 *
 * `employment_contract.pay_rate` is NOT NULL and `MOBILIZATION_INVALID_REASONS` is a closed
 * four-member set with no member for it, so a rateless row cannot be marked `invalid` in
 * the preview without widening the contracts package — which this lane does not own
 * (PD-40's rule, applied to a reason rather than an error code). Until that fifth member
 * exists the refusal lives HERE, and it runs BEFORE the first person is created so a sheet
 * that cannot be applied is refused with nothing applied.
 *
 * Inventing a rate instead — from `job_title_grade_rate`, or from another row — is the one
 * option that is not available: a rate the operator did not see in the preview is a rate
 * nobody approved, and «ممكن ميكانيكي يكون فيه أربعة ريتات».
 */
/**
 * The belt behind `decideRow`'s `no_pay_rate` brace. A committable row with no rate is now
 * `invalid` in the preview the operator approves, so this can only fire if a row's outcome
 * and its rate disagree — which would mean the stored preview and the stored rows had come
 * apart. It stays because that is a state worth failing loudly on rather than committing.
 */
function assertRowsApplicable(rows: readonly MobilizationRowDbRow[]): void {
  const rateless = rows.filter((row) => isCommittable(row.outcome) && !row.daily_rate)
  if (rateless.length === 0) return
  const numbers = rateless.map((row) => row.row_no)
  throw validationFailed(
    numbers.map((rowNo) => ({
      path: `rows.${rowNo}.daily_rate`,
      code: 'required',
      message_ar: 'الأجر اليومي مطلوب لكل سطر سيتم تثبيته',
      message_en: 'a committable row must carry a daily rate',
    })),
    `mobilization rows ${numbers.join(', ')} would create a contract with no pay rate; ` +
      'nothing was committed',
  )
}
