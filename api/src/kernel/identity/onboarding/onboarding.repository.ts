import type { OcrSuggestions, OnboardingDraft, OnboardingListQuery, OnboardingStatus } from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import type { Queryable } from '../person.repository.js'

/**
 * `onboarding_draft` reads and writes, and the ONE person insert this module owns
 * (P1-T10a, spec §1.3 and §2.4, migration 0104). Kept apart from
 * `onboarding.service.ts`'s rules for the reason `person.repository.ts` is kept apart
 * from `person.service.ts`: the SQL and the row shape here, the decisions there.
 *
 * The draft person is inserted here rather than through `person.repository.ts`'s
 * `insertPerson()` because that function takes `masterJobNumber: string` — required, and
 * correctly so for every path it serves, all of which assign one. A draft has NONE
 * (0103's own comment on the column: «NULLABLE only because a draft person does not have
 * one yet»), and the number is assigned by HR approval and by nothing else. Widening the
 * shared insert to accept a null would have made "every person has a job number" a thing
 * the type system stopped saying, for the sake of one caller for which it is false.
 *
 * `TIMESTAMPTZ` columns come back as `Date` and are converted with `toIso()`; that is the
 * honest conversion of an instant. `DATE` columns are not read here at all — the draft
 * carries none.
 */

export type OnboardingDraftDbRow = {
  id: string
  person_id: string
  person_name_ar: string | null
  site_id: string
  submitted_by: string
  submitted_at: Date | string | null
  status: OnboardingStatus
  reviewed_by: string | null
  reviewed_at: Date | string | null
  rejection_reason: string | null
  ocr_suggestions: OcrSuggestions | null
}

const DRAFT_COLUMNS = `
  od.id, od.person_id, p.name_ar AS person_name_ar, od.site_id, od.submitted_by, od.submitted_at, od.status,
  od.reviewed_by, od.reviewed_at, od.rejection_reason, od.ocr_suggestions
`

const DRAFT_FROM = `FROM onboarding_draft od JOIN person p ON p.id = od.person_id`

function toIso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

export function mapOnboardingDraft(row: OnboardingDraftDbRow): OnboardingDraft {
  return {
    id: row.id,
    person_id: row.person_id,
    person_name_ar: row.person_name_ar,
    site_id: row.site_id,
    submitted_by: row.submitted_by,
    submitted_at: toIso(row.submitted_at),
    status: row.status,
    reviewed_by: row.reviewed_by,
    reviewed_at: toIso(row.reviewed_at),
    rejection_reason: row.rejection_reason,
    ocr_suggestions: row.ocr_suggestions,
  }
}

export type InsertDraftPersonInput = {
  id: string
  nameAr: string
  nameEn: string | null
  nationalId: string | null
  passportNo: string | null
  nationalityId: string | null
  hireDate: string
  birthDate: string | null
  phone: string | null
  createdBy: string
}

/**
 * The person E-7 creates: `status = 'draft'`, no master job number, and — by the 0106
 * trigger — no ability to hold an employment contract until HR approves him.
 */
export async function insertDraftPerson(tx: Tx, input: InsertDraftPersonInput): Promise<void> {
  await tx.query(
    `INSERT INTO person
       (id, name_ar, name_en, national_id, passport_no, nationality_id, hire_date,
        birth_date, status, phone, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::date, 'draft', $9, $10)`,
    [
      input.id,
      input.nameAr,
      input.nameEn,
      input.nationalId,
      input.passportNo,
      input.nationalityId,
      input.hireDate,
      input.birthDate,
      input.phone,
      input.createdBy,
    ],
  )
}

export async function insertOnboardingDraft(
  tx: Tx,
  input: { id: string; personId: string; siteId: string; submittedBy: string },
): Promise<void> {
  await tx.query(
    `INSERT INTO onboarding_draft (id, person_id, site_id, submitted_by, status)
     VALUES ($1, $2, $3, $4, 'in_progress')`,
    [input.id, input.personId, input.siteId, input.submittedBy],
  )
}

export async function readDraftRow(
  queryable: Queryable,
  id: string,
): Promise<OnboardingDraftDbRow | undefined> {
  const { rows } = await queryable.query<OnboardingDraftDbRow>(
    `SELECT ${DRAFT_COLUMNS} ${DRAFT_FROM} WHERE od.id = $1`,
    [id],
  )
  return rows[0]
}

export async function readDraftRowOrThrow(
  queryable: Queryable,
  id: string,
): Promise<OnboardingDraftDbRow> {
  const row = await readDraftRow(queryable, id)
  if (!row) throw new Error(`onboarding draft ${id} does not exist`)
  return row
}

/**
 * Locks the draft for the transition about to be applied to it. Two HR reviewers with the
 * same queue open is not a hypothetical, and a draft approved twice would assign two
 * master job numbers to one man.
 */
export async function lockDraftRow(tx: Tx, id: string): Promise<OnboardingDraftDbRow> {
  const { rows } = await tx.query<OnboardingDraftDbRow>(
    `SELECT ${DRAFT_COLUMNS} ${DRAFT_FROM} WHERE od.id = $1 FOR UPDATE`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`onboarding draft ${id} does not exist`)
  return row
}

/** The only field of the draft itself the engineer's corrections may move. */
export async function updateDraftSite(tx: Tx, id: string, siteId: string): Promise<void> {
  await tx.query('UPDATE onboarding_draft SET site_id = $2 WHERE id = $1', [id, siteId])
}

export async function setDraftOcrSuggestions(
  tx: Tx,
  id: string,
  suggestions: OcrSuggestions,
): Promise<void> {
  await tx.query('UPDATE onboarding_draft SET ocr_suggestions = $2::jsonb WHERE id = $1', [
    id,
    JSON.stringify(suggestions),
  ])
}

export async function submitDraft(tx: Tx, id: string, by: string): Promise<void> {
  await tx.query(
    `UPDATE onboarding_draft
        SET status = 'submitted', submitted_by = $2, submitted_at = now()
      WHERE id = $1`,
    [id, by],
  )
}

export async function approveDraft(tx: Tx, id: string, by: string): Promise<void> {
  await tx.query(
    `UPDATE onboarding_draft
        SET status = 'approved', reviewed_by = $2, reviewed_at = now()
      WHERE id = $1`,
    [id, by],
  )
}

/**
 * `rejection_reason` is written in the SAME statement as the status, because
 * `onboarding_draft_rejection_has_reason` refuses the row otherwise — the schema saying
 * again what the service already said, so a second write path cannot forget to ask.
 */
export async function rejectDraft(
  tx: Tx,
  id: string,
  by: string,
  reason: string,
): Promise<void> {
  await tx.query(
    `UPDATE onboarding_draft
        SET status = 'rejected', rejection_reason = $3, reviewed_by = $2, reviewed_at = now()
      WHERE id = $1`,
    [id, by, reason],
  )
}

/** Promotion, and the only place `master_job_number` is ever written by this module. */
export async function promoteDraftPerson(
  tx: Tx,
  personId: string,
  masterJobNumber: string,
): Promise<void> {
  await tx.query(
    `UPDATE person
        SET status = 'probation', master_job_number = $2
      WHERE id = $1 AND status = 'draft'`,
    [personId, masterJobNumber],
  )
}

/** HR's review queue, oldest first: the man who has been waiting longest is the one to do. */
export async function listDraftRows(
  queryable: Queryable,
  query: OnboardingListQuery,
  page: { limit: number; offset: number },
): Promise<{ rows: OnboardingDraftDbRow[]; total: number }> {
  const values: unknown[] = []
  const conditions: string[] = []
  if (query.status) {
    values.push(query.status)
    conditions.push(`od.status = $${values.length}`)
  }
  if (query.site_id) {
    values.push(query.site_id)
    conditions.push(`od.site_id = $${values.length}`)
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  // INV-9: the count spans the whole filtered SET, never the page the caller asked for.
  const counted = await queryable.query<{ count: string }>(
    `SELECT count(*)::text AS count ${DRAFT_FROM} ${where}`,
    values,
  )

  const paged = [...values, page.limit, page.offset]
  const { rows } = await queryable.query<OnboardingDraftDbRow>(
    `SELECT ${DRAFT_COLUMNS}
       ${DRAFT_FROM}
       ${where}
      ORDER BY od.created_at ASC, od.id ASC
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    paged,
  )
  return { rows, total: Number(counted.rows[0]?.count ?? '0') }
}
