import type {
  AttendanceType,
  MobilizationBatchStatus,
  MobilizationInvalidReason,
  MobilizationOutcome,
  MobilizationRowPreview,
  PersonStatus,
  Readiness,
} from '@tajwal/contracts'
import type { Tx } from '../../../platform/db/tx.js'
import type { BusinessDate } from '../../../platform/time.js'

/**
 * `mobilization_batch` and `mobilization_row` reads and writes — the SQL and the row
 * shapes, kept apart from `mobilization.service.ts`'s rules for the reason
 * `person.repository.ts` is kept apart from `person.service.ts` (P1-T10b, spec §1.3,
 * §2.4, migration 0104).
 *
 * Two conventions carried over from the wave-1 repositories:
 *
 *   Every `DATE` column is cast to `::text` in the SELECT list. pg's default parser
 *   hands a `DATE` back as a JS `Date` at UTC midnight, and a business date is a
 *   `yyyy-MM-dd` STRING here (CONVENTIONS §3). `start_date` decides both the 60-day
 *   backdate window and the contract's `effective_from`, so a `Date` at UTC midnight
 *   would move a man's first paid day by a timezone.
 *
 *   `daily_rate` is read as `::text`. It is `NUMERIC(18,4)` in the column and a decimal
 *   STRING everywhere else (INV-5); nothing in this module parses it, adds to it or
 *   rounds it — it is carried from the sheet to `employment_contract.pay_rate` unchanged.
 */

export type Queryable = Pick<Tx, 'query'>

/**
 * What is stored in `mobilization_batch.preview`: the preview the operator saw, plus the
 * business date it was computed as-of.
 *
 * The as-of is stored rather than re-read from a clock at commit, and that is what makes
 * the hash mean what it says. The 60-day backdate window (`MOBILIZATION_MAX_BACKDATE_DAYS`)
 * moves every night; if commit measured it from ITS own day, a batch previewed on the
 * boundary and committed the next morning would recompute a different `invalid` count and
 * be refused as stale — reporting that the population moved when only the calendar had.
 * `PreviewStale` has to mean the POPULATION moved, or operators learn to retry it away.
 *
 * `attendance_type` lives here too: `mobilization_batch` has no column for it (0104), and
 * it is the batch default commit copies onto every contract.
 */
export type StoredPreview = {
  as_of: BusinessDate
  attendance_type: AttendanceType
  rows: MobilizationRowPreview[]
}

export type MobilizationBatchDbRow = {
  id: string
  site_id: string
  work_package_id: string | null
  department_id: string | null
  submitted_by: string
  status: MobilizationBatchStatus
  preview: StoredPreview
  preview_hash: string
  committed_at: Date | string | null
  committed_by: string | null
}

/** One `mobilization_row`, as the table holds it. */
export type MobilizationRowDbRow = {
  batch_id: string
  row_no: number
  name_ar: string
  national_id: string | null
  id_or_passport: string | null
  job_title_id: string | null
  grade_id: string | null
  device_work_code: string | null
  daily_rate: string | null
  start_date: string | null
  readiness: Readiness
  notes: string | null
  outcome: MobilizationOutcome
  invalid_reasons: MobilizationInvalidReason[]
  person_id: string | null
  person_name_ar: string | null
  contract_id: string | null
  candidate_person_id: string | null
  candidate_person_name_ar: string | null
}

const BATCH_COLUMNS = `
  b.id, b.site_id, b.work_package_id, b.department_id, b.submitted_by, b.status,
  b.preview, b.preview_hash, b.committed_at, b.committed_by
`

const ROW_COLUMNS = `
  r.batch_id, r.row_no, r.name_ar, r.national_id, r.id_or_passport, r.job_title_id,
  r.grade_id, r.device_work_code, r.daily_rate::text AS daily_rate, r.start_date::text AS start_date,
  r.readiness, r.notes, r.outcome, r.invalid_reasons, r.person_id, r.contract_id,
  p.name_ar AS person_name_ar, r.candidate_person_id, cp.name_ar AS candidate_person_name_ar
`

const ROW_FROM = `FROM mobilization_row r
       LEFT JOIN person p ON p.id = r.person_id
       LEFT JOIN person cp ON cp.id = r.candidate_person_id`

// --------------------------------------------------------------- the population

/**
 * A person the sheet's id documents might belong to. `status` is carried because it is
 * what separates `matched_existing` from `duplicate_candidate` (spec §2.4), and `name_ar`
 * because PD-41's third limb needs to see whether the spelling AGREES — an annotation
 * that escalates a row to a human, never one that decides it (INV-8).
 */
export type PopulationPerson = {
  id: string
  name_ar: string
  national_id: string | null
  passport_no: string | null
  status: PersonStatus
}

/**
 * Every person any of the sheet's id documents could belong to, in ONE query rather than
 * one per row: case A6 is 456 rows, and 456 round trips inside a `beforeEach` is a preview
 * nobody waits for.
 *
 * Archived persons are INCLUDED. `person_national_id_live` (0103) is unique only over
 * non-archived rows, so an archived man may still hold the id a sheet row carries — and
 * spec §2.4 says an id belonging to an archived person is exactly a `duplicate_candidate`.
 * Filtering them out here would silently turn that row into `new_person` and create the
 * second file the outcome exists to prevent.
 */
export async function readPopulation(
  queryable: Queryable,
  keys: { nationalIds: readonly string[]; passports: readonly string[] },
): Promise<PopulationPerson[]> {
  if (keys.nationalIds.length === 0 && keys.passports.length === 0) return []
  const { rows } = await queryable.query<PopulationPerson>(
    `SELECT p.id, p.name_ar, p.national_id, p.passport_no, p.status
       FROM person p
      WHERE p.national_id = ANY($1::text[])
         OR p.passport_no = ANY($2::text[])
      ORDER BY p.id`,
    [[...keys.nationalIds], [...keys.passports]],
  )
  return rows
}

/**
 * The other half of §2.4's `duplicate_candidate`: «or an identifier collision».
 *
 * A `person_identifier(kind = 'national_id')` chain is a national id somebody entered
 * against a man through E-4 or `POST /persons/{id}/identifiers`, and it does not have to
 * agree with his `person.national_id` column. A sheet row whose id collides with one is
 * evidence of two records of one man exactly as a column match is — so it escalates, and
 * `matched_on` is still `national_id`, because the collision was decided by an id.
 *
 * Live AS-OF the preview's own date, with the same half-open `[from, to)` every dated
 * table here uses: a chain that was closed last year is not a collision today. At most one
 * row can come back per value — `person_identifier_one_live_owner` (0103) is a gist
 * EXCLUDE over (kind, value, scope, validity) — so the caller's map has no ambiguity to
 * resolve and no arbitrary winner to pick.
 */
export async function readNationalIdIdentifierOwners(
  queryable: Queryable,
  values: readonly string[],
  asOf: BusinessDate,
): Promise<Array<{ value: string; person_id: string; person_name_ar: string }>> {
  if (values.length === 0) return []
  const { rows } = await queryable.query<{
    value: string
    person_id: string
    person_name_ar: string
  }>(
    `SELECT pi.value, pi.person_id, p.name_ar AS person_name_ar
       FROM person_identifier pi
       JOIN person p ON p.id = pi.person_id
      WHERE pi.kind = 'national_id'
        AND pi.value = ANY($1::text[])
        AND pi.valid_from <= $2::date
        AND (pi.valid_to IS NULL OR $2::date < pi.valid_to)
      ORDER BY pi.value, pi.person_id`,
    [[...values], asOf],
  )
  return rows
}

/** Which of the sheet's job titles exist. An id that names no row is `unknown_job_title`. */
export async function readKnownJobTitleIds(
  queryable: Queryable,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const { rows } = await queryable.query<{ id: string }>(
    'SELECT id FROM job_title WHERE id = ANY($1::text[])',
    [[...ids]],
  )
  return new Set(rows.map((row) => row.id))
}

/**
 * `asOf − days`, computed by the DATABASE and returned as a `yyyy-MM-dd` string.
 *
 * Deliberately not JavaScript: a `new Date(...)` minus 60 days crosses a DST boundary in
 * Asia/Amman twice a year and lands on the wrong day, and `platform/time.ts` is the one
 * place allowed to decide what day it is (CONVENTIONS §3). Postgres `date` arithmetic has
 * no timezone in it at all, which is what a business date wants.
 */
export async function readBackdateFloor(
  queryable: Queryable,
  asOf: BusinessDate,
  days: number,
): Promise<BusinessDate> {
  const { rows } = await queryable.query<{ floor: string }>(
    'SELECT ($1::date - $2::int)::text AS floor',
    [asOf, days],
  )
  const floor = rows[0]?.floor
  if (!floor) throw new Error(`could not compute the backdate floor for ${asOf}`)
  return floor
}

export async function readDefaultLegalEntityId(queryable: Queryable): Promise<string> {
  const { rows } = await queryable.query<{ id: string }>(
    'SELECT default_legal_entity_id() AS id',
  )
  const id = rows[0]?.id
  if (!id) throw new Error('no default legal_entity row — has migration 0003 run?')
  return id
}

// -------------------------------------------------------------------- the batch

export type InsertBatchInput = {
  id: string
  siteId: string
  workPackageId: string | null
  departmentId: string | null
  submittedBy: string
  preview: StoredPreview
  previewHash: string
}

export async function insertBatch(tx: Tx, input: InsertBatchInput): Promise<void> {
  await tx.query(
    `INSERT INTO mobilization_batch
       (id, site_id, work_package_id, department_id, submitted_by, status, preview, preview_hash)
     VALUES ($1, $2, $3, $4, $5, 'previewed', $6::jsonb, $7)`,
    [
      input.id,
      input.siteId,
      input.workPackageId,
      input.departmentId,
      input.submittedBy,
      JSON.stringify(input.preview),
      input.previewHash,
    ],
  )
}

export async function readBatch(
  queryable: Queryable,
  batchId: string,
): Promise<MobilizationBatchDbRow | undefined> {
  const { rows } = await queryable.query<MobilizationBatchDbRow>(
    `SELECT ${BATCH_COLUMNS} FROM mobilization_batch b WHERE b.id = $1`,
    [batchId],
  )
  return rows[0]
}

/**
 * The same read, holding the row until the transaction ends. Two operators pressing
 * «تثبيت» on one batch is the retry-after-a-dropped-connection case, and without the lock
 * both would pass the `status = 'previewed'` check and commit the crew twice.
 */
export async function readBatchForUpdate(
  tx: Tx,
  batchId: string,
): Promise<MobilizationBatchDbRow | undefined> {
  const { rows } = await tx.query<MobilizationBatchDbRow>(
    `SELECT ${BATCH_COLUMNS} FROM mobilization_batch b WHERE b.id = $1 FOR UPDATE`,
    [batchId],
  )
  return rows[0]
}

export async function markBatchCommitted(
  tx: Tx,
  batchId: string,
  by: string,
  preview: StoredPreview,
): Promise<void> {
  await tx.query(
    `UPDATE mobilization_batch
        SET status = 'committed', committed_by = $2, committed_at = now(), preview = $3::jsonb
      WHERE id = $1`,
    [batchId, by, JSON.stringify(preview)],
  )
}

// --------------------------------------------------------------------- the rows

/**
 * The whole sheet in one statement, through `jsonb_to_recordset`.
 *
 * 456 separate INSERTs would be 456 round trips in a path that runs inside one
 * transaction while a human waits, and a hand-built multi-VALUES list of 6,840
 * placeholders is a string this file would have to assemble. The recordset keeps every
 * value a bound parameter and `daily_rate` a decimal STRING until Postgres itself casts
 * it to `NUMERIC(18,4)` — no JavaScript number ever holds a rate (INV-5).
 */
export async function insertRows(
  tx: Tx,
  batchId: string,
  rows: readonly MobilizationRowPreview[],
): Promise<void> {
  if (rows.length === 0) return
  await tx.query(
    `INSERT INTO mobilization_row
       (batch_id, row_no, name_ar, national_id, id_or_passport, job_title_id, grade_id, device_work_code,
        daily_rate, start_date, readiness, notes, outcome, invalid_reasons, person_id,
        candidate_person_id)
     SELECT $1, r.row_no, r.name_ar, r.national_id, r.id_or_passport, r.job_title_id,
            r.grade_id, r.device_work_code, r.daily_rate::numeric, r.start_date::date, r.readiness, r.notes,
            r.outcome, r.invalid_reasons, r.person_id, r.candidate_person_id
       FROM jsonb_to_recordset($2::jsonb) AS r(
         row_no int, name_ar text, national_id text, id_or_passport text, job_title_id text,
         grade_id text, device_work_code text, daily_rate text, start_date text, readiness jsonb, notes text,
         outcome text, invalid_reasons text[], person_id text, candidate_person_id text)`,
    [batchId, JSON.stringify(rows)],
  )
}

export async function readBatchRows(
  queryable: Queryable,
  batchId: string,
): Promise<MobilizationRowDbRow[]> {
  const { rows } = await queryable.query<MobilizationRowDbRow>(
    `SELECT ${ROW_COLUMNS} ${ROW_FROM} WHERE r.batch_id = $1 ORDER BY r.row_no`,
    [batchId],
  )
  return rows
}

/**
 * What commit did to the rows it applied: the person it created or matched and the
 * contract it wrote. `outcome` is deliberately NOT among the columns — commit applies the
 * previewed outcomes and never revises one, so a write path that could change an outcome
 * here would be the one thing `PreviewStale` exists to make impossible.
 */
export async function markRowsApplied(
  tx: Tx,
  batchId: string,
  applied: ReadonlyArray<{ row_no: number; person_id: string; contract_id: string }>,
): Promise<void> {
  if (applied.length === 0) return
  await tx.query(
    `UPDATE mobilization_row m
        SET person_id = a.person_id, contract_id = a.contract_id
       FROM jsonb_to_recordset($2::jsonb)
            AS a(row_no int, person_id text, contract_id text)
      WHERE m.batch_id = $1 AND m.row_no = a.row_no`,
    [batchId, JSON.stringify(applied)],
  )
}

// ----------------------------------------------------------------- readiness tags

/** The three readiness gates and their corresponding tag system kinds. */
export const READINESS_TAG_KINDS = {
  medical: 'ready_medical',
  safety: 'ready_safety',
  equipment: 'ready_equipment',
} as const

/**
 * Spec §2.4: readiness is stored on the row «and on the contract as tags WHEN THE TAG
 * EXISTS». No phase-1 seed writes these three codes, so today this returns an empty map
 * and commit attaches nothing — which is the stated behaviour and not a silent failure.
 * The alternative, creating the tags here, would have this module inventing catalogue rows
 * A-6 owns; a tag nobody defined is not a tag anybody can filter on.
 *
 * Retired tags are excluded, and `applies_to` must include `contract` (PD-10): readiness
 * is a fact about one posting, not about a man for the rest of his life.
 */
export async function readReadinessTagIds(
  queryable: Queryable,
  legalEntityId: string,
): Promise<Map<keyof typeof READINESS_TAG_KINDS, string>> {
  const kinds = Object.values(READINESS_TAG_KINDS)
  const { rows } = await queryable.query<{ system_kind: string; id: string }>(
    `SELECT system_kind, id
       FROM tag
      WHERE legal_entity_id = $1
        AND system_kind = ANY($2::text[])
        AND retired_at IS NULL
        AND 'contract' = ANY(applies_to)`,
    [legalEntityId, kinds],
  )
  const byKind = new Map(rows.map((row) => [row.system_kind, row.id]))
  const found = new Map<keyof typeof READINESS_TAG_KINDS, string>()
  for (const [gate, kind] of Object.entries(READINESS_TAG_KINDS) as Array<
    [keyof typeof READINESS_TAG_KINDS, string]
  >) {
    const tagId = byKind.get(kind)
    if (tagId) found.set(gate, tagId)
  }
  return found
}

export async function insertContractTagMemberships(
  tx: Tx,
  memberships: ReadonlyArray<{
    id: string
    tagId: string
    contractId: string
    validFrom: string
    grantedBy: string
  }>,
): Promise<void> {
  if (memberships.length === 0) return
  await tx.query(
    `INSERT INTO tag_membership (id, tag_id, subject_kind, subject_ref, valid_from, granted_by)
     SELECT m.id, m.tag_id, 'contract', m.subject_ref, m.valid_from::date, m.granted_by
       FROM jsonb_to_recordset($1::jsonb)
            AS m(id text, tag_id text, subject_ref text, valid_from text, granted_by text)`,
    [
      JSON.stringify(
        memberships.map((membership) => ({
          id: membership.id,
          tag_id: membership.tagId,
          subject_ref: membership.contractId,
          valid_from: membership.validFrom,
          granted_by: membership.grantedBy,
        })),
      ),
    ],
  )
}
