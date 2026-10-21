import type { PersonGender, PersonRow, PersonStatus } from '@tajwal/contracts'
import { ulid } from 'ulid'
import type { Tx } from '../../platform/db/tx.js'
import { scoped, type ScopeContext, type ScopeKind } from '../iam/index.js'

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
  ss_enrolled_from: string | null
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
  p.ss_enrolled, p.ss_enrolled_from::text AS ss_enrolled_from, p.ss_number,
  p.fingerprint_exempt, p.primary_contract_id, p.phone, p.notes, p.merged_into_person_id, p.archived_at, p.created_at
`

function toIso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

// ------------------------------------------------------------- §2.7 data scope

/**
 * Spec §2.7's scope resolution, in one place because two files read persons.
 *
 * A `data_scope` row of kind `client`, `site`, `department` or `work_package` names
 * nothing `person` carries: those four are columns of `employment_contract` (the
 * client through the contract's site). So the grant is not a column filter at all —
 * it is a PREDICATE OVER THE CONTRACTS, and a person is visible when ANY of his live
 * contracts is in scope. A `legal_entity` grant stays what it always was, a column on
 * the person himself, and `scoped()` ANDs it on top as the outer boundary.
 *
 * **The four kinds are OR'ed, never ANDed**, and that is a decision rather than a
 * convenience. A `data_scope` row is a GRANT, so adding one may only ever widen what
 * an account sees: a manager granted `site = S` and then additionally
 * `work_package = W` elsewhere must see both, and under an intersection the second
 * grant would have taken the first one away. It also cannot be written as one
 * `scoped()` call, because `scoped()` CONJOINS the kinds it is handed — exactly right
 * for the dimensions of one row, and the wrong shape for a union of grants — so each
 * kind is passed to it on its own and the disjunction is assembled here. `scoped()`
 * still owns every piece of SQL that touches a scope ref: the refs are data and travel
 * in `values`, and the only strings interpolated below are this file's own constants.
 */
const CONTRACT_SCOPE_COLUMNS: ReadonlyArray<readonly [ScopeKind, string]> = [
  ['client', 'scope_site.client_id'],
  ['site', 'scope_ec.site_id'],
  ['department', 'scope_ec.department_id'],
  ['work_package', 'scope_ec.work_package_id'],
]

/**
 * "This contract row is one the caller may see" — `undefined` when the context holds
 * no contract-level grant at all, which is what makes every call site below a no-op
 * for a legal-entity-scoped staff account.
 *
 * `contractAlias` is the caller's own code-side alias (`ec`, `ecs`, …), never input:
 * the same rule `scoped()` states for its column names.
 */
export function contractScopeClause(
  ctx: ScopeContext,
  values: unknown[],
  contractAlias: string,
): string | undefined {
  const granted = CONTRACT_SCOPE_COLUMNS.filter(([kind]) =>
    ctx.scopes.some((scope) => scope.kind === kind),
  )
  if (granted.length === 0) return undefined

  const clauses = granted.map(([kind, column]) => {
    const before = values.length
    // One kind per call, so `scoped()` emits exactly one `IN (…)` and the OR below
    // stays a union of grants. It appends its refs after the values it was handed,
    // and only those appended refs are carried back onto the caller's array.
    const perKind = scoped(
      {
        text: `SELECT 1
                 FROM employment_contract scope_ec
                 JOIN site scope_site ON scope_site.id = scope_ec.site_id
                WHERE scope_ec.id = ${contractAlias}.id`,
        values: values.slice(),
      },
      ctx,
      { [kind]: column },
    )
    values.push(...perKind.values.slice(before))
    return `EXISTS (${perKind.text})`
  })
  return `(${clauses.join(' OR ')})`
}

/**
 * Which of a person's in-scope contracts make him visible.
 *
 * - `live` — a contract live on `ctx.asOf` (§2.7 as first written). The default, and
 *   what every WRITE path keeps: editing, archiving or merging a person needs a contract
 *   in the caller's scope today.
 * - `historical` — a contract that has STARTED by `ctx.asOf`, live or since ended
 *   (PD-776). For read and discovery paths only: an ex-employee of a site stays findable
 *   by that site's manager, who still reviews his past months, approves his old sheets
 *   and answers for his payroll. It never reaches a contract outside the caller's scope
 *   (the scope test is the same `contractScopeClause`), and it grants no new action —
 *   every operational write still checks a contract valid on ITS own date.
 */
export type PersonVisibility = 'live' | 'historical'

/**
 * "This person holds a live contract the caller may see" — the §2.7 sentence itself,
 * as a WHERE clause over a query that aliases `person` as `p`. `undefined` when the
 * context grants nothing at contract level, so a legal-entity-scoped account keeps
 * seeing the person with no contract at all (a person approved out of onboarding
 * before HR gets to his contract is still a person, FR-EMP-8).
 *
 * `asOfIndex` names an existing `$n` holding `ctx.asOf`; without one the date is
 * appended here. Liveness is the contract's own `[effective_from, effective_to)`, the
 * same half-open window every other predicate in this module uses; `historical` keeps
 * only its lower bound (see `PersonVisibility`).
 */
export function personInScopeClause(
  ctx: ScopeContext,
  values: unknown[],
  asOfIndex?: number,
  visibility: PersonVisibility = 'live',
): string | undefined {
  const inScope = contractScopeClause(ctx, values, 'visible_ec')
  if (!inScope) return undefined

  let asOf = asOfIndex
  if (asOf === undefined) {
    values.push(ctx.asOf)
    asOf = values.length
  }
  const notEnded = visibility === 'live'
    ? `
                     AND (visible_ec.effective_to IS NULL OR $${asOf}::date < visible_ec.effective_to)`
    : ''
  return `EXISTS (SELECT 1
                    FROM employment_contract visible_ec
                   WHERE visible_ec.person_id = p.id
                     AND visible_ec.effective_from <= $${asOf}::date${notEnded}
                     AND ${inScope})`
}

/**
 * What `scoped()` itself is given for a query over `person`.
 *
 * The legal-entity column stays whenever it is granted — and ALSO when nothing at all
 * is, because `scoped()` answers an empty grant with `FALSE` and that is the
 * fail-closed floor a context with no scopes must keep hitting. Only a context whose
 * grants are ALL contract-level drops it, and there `personInScopeClause()` is the
 * floor instead: an external rep holds `client` and no legal entity (spec §2.5), and
 * asking `scoped()` for a legal-entity column he was never granted would answer FALSE
 * and show him nothing.
 */
export function personScopeColumns(ctx: ScopeContext): Partial<Record<ScopeKind, string>> {
  const grantsLegalEntity = ctx.scopes.some((scope) => scope.kind === 'legal_entity')
  const grantsContractScope = CONTRACT_SCOPE_COLUMNS.some(([kind]) =>
    ctx.scopes.some((scope) => scope.kind === kind),
  )
  return grantsLegalEntity || !grantsContractScope ? { legal_entity: 'p.legal_entity_id' } : {}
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
    ss_enrolled_from: row.ss_enrolled_from,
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
 * design — `kernel/iam/index.js`'s own contract) and through §2.7's contract-level
 * predicate. A row outside the caller's granted legal entity — or belonging to a man
 * none of whose live contracts is in the caller's scope — comes back as no row at all,
 * which is what lets the service answer a 404 rather than confirm that somebody else's
 * person exists.
 *
 * The list and this share one predicate on purpose: a scoped list in front of an
 * unscoped `GET /persons/{id}` is the same leak with one more click before it.
 */
export async function readScopedPersonRow(
  queryable: Queryable,
  id: string,
  ctx: ScopeContext,
  visibility: PersonVisibility = 'live',
): Promise<PersonDbRow | undefined> {
  const values: unknown[] = [id]
  const conditions = ['p.id = $1']
  const inScope = personInScopeClause(ctx, values, undefined, visibility)
  if (inScope) conditions.push(inScope)

  const query = scoped(
    {
      text: `SELECT ${PERSON_COLUMNS} FROM person p WHERE ${conditions.join(' AND ')}`,
      values,
    },
    ctx,
    personScopeColumns(ctx),
  )
  const { rows } = await queryable.query<PersonDbRow>(query.text, query.values)
  return rows[0]
}

export async function readScopedPersonRowOrThrow(
  queryable: Queryable,
  id: string,
  ctx: ScopeContext,
  visibility: PersonVisibility = 'live',
): Promise<PersonDbRow> {
  const row = await readScopedPersonRow(queryable, id, ctx, visibility)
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
 * created person. Called inside the SAME transaction as the insert it feeds. The
 * transaction advisory lock serializes both HR creation and onboarding approval over
 * the global unique number, so neither can observe the other's old MAX.
 */
export async function nextMasterJobNumber(tx: Tx): Promise<string> {
  await tx.query('SELECT pg_advisory_xact_lock(1000000009)')
  const { rows } = await tx.query<{ next: string }>(
    `SELECT (COALESCE(MAX(master_job_number::bigint), 89999) + 1)::text AS next
       FROM person
      WHERE master_job_number ~ '^[0-9]+$'`,
  )
  return rows[0]?.next ?? '90000'
}

export type InsertPersonInput = {
  id: string
  legalEntityId: string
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
  ssEnrolledFrom: string | null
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
       (id, legal_entity_id, master_job_number, name_ar, name_en, national_id, passport_no, nationality_id,
        hire_date, birth_date, gender, status, ss_registered_wage, ss_enrolled, ss_number,
        fingerprint_exempt, phone, notes, created_by, ss_enrolled_from)
     VALUES ($1, $20, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12::numeric, $13,
             $14, $15, $16, $17, $18, $19::date)`,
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
      input.ssEnrolledFrom,
      input.legalEntityId,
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
  ss_enrolled_from: string | null
  ss_number: string | null
  fingerprint_exempt: boolean
  phone: string | null
  notes: string | null
}>

const DATE_COLUMNS = new Set(['hire_date', 'birth_date', 'ss_enrolled_from'])
const NUMERIC_COLUMNS = new Set(['ss_registered_wage'])

export async function updatePerson(tx: Tx, id: string, patch: PersonPatch, legalEntityId: string): Promise<void> {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined)
  if (entries.length === 0) return

  const setClauses: string[] = []
  const values: unknown[] = []
  for (const [column, value] of entries) {
    values.push(value)
    const cast = DATE_COLUMNS.has(column) ? '::date' : NUMERIC_COLUMNS.has(column) ? '::numeric' : ''
    setClauses.push(`${column} = $${values.length}${cast}`)
  }
  values.push(id, legalEntityId)
  await tx.query(
    `UPDATE person SET ${setClauses.join(', ')} WHERE id = $${values.length - 1} AND legal_entity_id = $${values.length}`,
    values,
  )
}

export async function archivePerson(tx: Tx, id: string): Promise<void> {
  await tx.query(
    "UPDATE person SET status = 'archived', archived_at = now() WHERE id = $1",
    [id],
  )
}
