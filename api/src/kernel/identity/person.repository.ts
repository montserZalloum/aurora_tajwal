import type { PersonGender, PersonRow, PersonStatus } from '@tajwal/contracts'
import { ulid } from 'ulid'
import type { Tx } from '../../platform/db/tx.js'
import { scoped, type ScopeContext } from '../iam/index.js'

/**
 * `person` reads and writes — the row shape and the SQL, kept apart from
 * `person.service.ts`'s business rules (P1-T05, spec §1.2, migration 0103).
 *
 * Every date column is cast to `::text` in the SELECT list on purpose: pg's default
 * parser hands a `DATE` back as a JS `Date` at UTC midnight, and a business date is a
 * `yyyy-MM-dd` STRING here (CONVENTIONS §3) — the same reason `rule-set.service.ts`
 * casts `effective_from`. `TIMESTAMPTZ` columns are left as `Date` and converted with
 * `toIso()` below, because they are an INSTANT and `.toISOString()` is the honest
 * conversion of one.
 */

export type Queryable = Pick<Tx, 'query'>

export type PersonDbRow = {
  id: string
  legal_entity_id: string
  master_job_number: string | null
  name_ar: string
  name_en: string | null
  national_id: string | null
  passport_no: string | null
  nationality_id: string | null
  hire_date: string
  birth_date: string | null
  gender: PersonGender | null
  status: PersonStatus
  ss_registered_wage: string | null
  ss_enrolled: boolean
  ss_number: string | null
  fingerprint_exempt: boolean
  primary_contract_id: string | null
  phone: string | null
  notes: string | null
  merged_into_person_id: string | null
  archived_at: Date | string | null
  created_at: Date | string
}

const PERSON_COLUMNS = `
  p.id, p.legal_entity_id, p.master_job_number, p.name_ar, p.name_en, p.national_id,
  p.passport_no, p.nationality_id, p.hire_date::text AS hire_date,
  p.birth_date::text AS birth_date, p.gender, p.status, p.ss_registered_wage,
  p.ss_enrolled, p.ss_number, p.fingerprint_exempt, p.primary_contract_id, p.phone,
  p.notes, p.merged_into_person_id, p.archived_at, p.created_at
`

function toIso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

/**
 * `merged` is NOT a column: it is true only when the CALLER followed a redirect to
 * reach this row (`PersonService.byJobNumber`'s own contract). `get()` never follows
 * one, so it always passes `false` here.
 */
export function mapPersonRow(row: PersonDbRow, merged: boolean): PersonRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    master_job_number: row.master_job_number,
    name_ar: row.name_ar,
    name_en: row.name_en,
    national_id: row.national_id,
    passport_no: row.passport_no,
    nationality_id: row.nationality_id,
    hire_date: row.hire_date,
    birth_date: row.birth_date,
    gender: row.gender,
    status: row.status,
    ss_registered_wage: row.ss_registered_wage,
    ss_enrolled: row.ss_enrolled,
    ss_number: row.ss_number,
    fingerprint_exempt: row.fingerprint_exempt,
    primary_contract_id: row.primary_contract_id,
    phone: row.phone,
    notes: row.notes,
    merged_into_person_id: row.merged_into_person_id,
    merged,
    archived_at: toIso(row.archived_at),
    created_at: toIso(row.created_at) as string,
  }
}

/** By id, with no scope predicate — for a row this transaction just wrote itself. */
export async function readPersonRow(queryable: Queryable, id: string): Promise<PersonDbRow | undefined> {
  const { rows } = await queryable.query<PersonDbRow>(
    `SELECT ${PERSON_COLUMNS} FROM person p WHERE p.id = $1`,
    [id],
  )
  return rows[0]
}

export async function readPersonRowOrThrow(queryable: Queryable, id: string): Promise<PersonDbRow> {
  const row = await readPersonRow(queryable, id)
  if (!row) throw new Error(`person ${id} does not exist`)
  return row
}

/**
 * By id, THROUGH `scoped()` (mandatory: a call without a `ScopeContext` throws by
 * design — `kernel/iam/index.js`'s own contract). A row outside the caller's granted
 * legal entity comes back as no row at all, which is what lets the service answer a
 * 404 rather than confirm that somebody else's person exists.
 */
export async function readScopedPersonRow(
  queryable: Queryable,
  id: string,
  ctx: ScopeContext,
): Promise<PersonDbRow | undefined> {
  const query = scoped(
    { text: `SELECT ${PERSON_COLUMNS} FROM person p WHERE p.id = $1`, values: [id] },
    ctx,
    { legal_entity: 'p.legal_entity_id' },
  )
  const { rows } = await queryable.query<PersonDbRow>(query.text, query.values)
  return rows[0]
}

export async function readScopedPersonRowOrThrow(
  queryable: Queryable,
  id: string,
  ctx: ScopeContext,
): Promise<PersonDbRow> {
  const row = await readScopedPersonRow(queryable, id, ctx)
  if (!row) throw new Error(`person ${id} does not exist`)
  return row
}

/** The row `person_national_id_live` already refuses a SECOND insert of, read early. */
export async function findLiveNationalIdHolder(
  queryable: Queryable,
  nationalId: string,
): Promise<string | undefined> {
  const { rows } = await queryable.query<{ id: string }>(
    "SELECT id FROM person WHERE national_id = $1 AND status <> 'archived' LIMIT 1",
    [nationalId],
  )
  return rows[0]?.id
}

/**
 * The next master job number, `MAX + 1` over the numeric ones — 90000 is where the
 * fixtures start, so the estate's own witnesses (82xxx) never collide with a freshly
 * created person. Called inside the SAME transaction as the insert it feeds.
 */
export async function nextMasterJobNumber(tx: Tx): Promise<string> {
  const { rows } = await tx.query<{ next: string }>(
    `SELECT (COALESCE(MAX(master_job_number::bigint), 89999) + 1)::text AS next
       FROM person
      WHERE master_job_number ~ '^[0-9]+$'`,
  )
  return rows[0]?.next ?? '90000'
}

export type InsertPersonInput = {
  id: string
  nameAr: string
  nameEn: string | null
  nationalId: string | null
  passportNo: string | null
  nationalityId: string | null
  hireDate: string
  birthDate: string | null
  gender: PersonGender | null
  status: PersonStatus
  ssRegisteredWage: string | null
  ssEnrolled: boolean
  ssNumber: string | null
  fingerprintExempt: boolean
  phone: string | null
  notes: string | null
  masterJobNumber: string
  createdBy: string
}

export async function insertPerson(tx: Tx, input: InsertPersonInput): Promise<void> {
  await tx.query(
    `INSERT INTO person
       (id, master_job_number, name_ar, name_en, national_id, passport_no, nationality_id,
        hire_date, birth_date, gender, status, ss_registered_wage, ss_enrolled, ss_number,
        fingerprint_exempt, phone, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12::numeric, $13,
             $14, $15, $16, $17, $18)`,
    [
      input.id,
      input.masterJobNumber,
      input.nameAr,
      input.nameEn,
      input.nationalId,
      input.passportNo,
      input.nationalityId,
      input.hireDate,
      input.birthDate,
      input.gender,
      input.status,
      input.ssRegisteredWage,
      input.ssEnrolled,
      input.ssNumber,
      input.fingerprintExempt,
      input.phone,
      input.notes,
      input.createdBy,
    ],
  )
}

/**
 * Writes the `internal_reference` chain in the SAME transaction as the person it
 * names — §2.2's "the four chains are uniform from the first row", made literal.
 */
export async function insertInternalReferenceIdentifier(
  tx: Tx,
  args: { personId: string; masterJobNumber: string; validFrom: string; createdBy: string },
): Promise<void> {
  await tx.query(
    `INSERT INTO person_identifier (id, person_id, kind, value, valid_from, source, created_by)
     VALUES ($1, $2, 'internal_reference', $3, $4::date, 'hr_creation', $5)`,
    [ulid(), args.personId, args.masterJobNumber, args.validFrom, args.createdBy],
  )
}

/**
 * Every field `UpdatePersonInput` may carry, keyed by column. `undefined` means the
 * caller did not name the field (zod's `.partial()` leaves it out of the parsed
 * object rather than filling in the field's own default) — and only named fields are
 * written, which is what makes this a PATCH rather than a second CREATE.
 */
export type PersonPatch = Partial<{
  name_ar: string
  name_en: string | null
  national_id: string | null
  passport_no: string | null
  nationality_id: string | null
  hire_date: string
  birth_date: string | null
  gender: PersonGender | null
  ss_registered_wage: string | null
  ss_enrolled: boolean
  ss_number: string | null
  fingerprint_exempt: boolean
  phone: string | null
  notes: string | null
}>

const DATE_COLUMNS = new Set(['hire_date', 'birth_date'])
const NUMERIC_COLUMNS = new Set(['ss_registered_wage'])

export async function updatePerson(tx: Tx, id: string, patch: PersonPatch): Promise<void> {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined)
  if (entries.length === 0) return

  const setClauses: string[] = []
  const values: unknown[] = []
  for (const [column, value] of entries) {
    values.push(value)
    const cast = DATE_COLUMNS.has(column) ? '::date' : NUMERIC_COLUMNS.has(column) ? '::numeric' : ''
    setClauses.push(`${column} = $${values.length}${cast}`)
  }
  values.push(id)
  await tx.query(`UPDATE person SET ${setClauses.join(', ')} WHERE id = $${values.length}`, values)
}

export async function archivePerson(tx: Tx, id: string): Promise<void> {
  await tx.query(
    "UPDATE person SET status = 'archived', archived_at = now() WHERE id = $1",
    [id],
  )
}
