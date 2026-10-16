import type {
  AttendanceType,
  ContractAllowanceReadRow,
  ContractAllowanceScope,
  ContractStatus,
  EmploymentContractRow,
  PayRateKind,
} from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'
import { contractDaysMovedHooks } from './contract-days-moved-hooks.js'
import { scoped, type ScopeContext } from '../iam/index.js'
import { commercialContractLabelSql } from '../org/contract-label.js'

/**
 * `employment_contract` reads and writes — the row shape and the SQL, kept apart from
 * `contract.service.ts`'s business rules (P1-T06, spec §1.2 and §2.2, migrations
 * `0103_identity.sql` and `0106_triggers.sql`).
 *
 * Three properties of this file are the case bank rather than style, and each of them
 * is one edit away from being lost:
 *
 *   **Liveness on a date is the RANGE and never the status column.** `[from, to)` —
 *   `effective_from <= $d AND (effective_to IS NULL OR $d < effective_to)` — is the only
 *   as-of predicate here. A2's May pair carries `status = 'ended'` (it was superseded on
 *   07-01) while being perfectly live on 05-15, so an `as_of` filtered on
 *   `status = 'active'` answers May with an empty list and looks tidy doing it.
 *
 *   **Rates come off the contract and off nothing else.** «ممكن ميكانيكي يكون فيه أربعة
 *   ريتات» (س53). The title/grade DEFAULTS table (`kernel/lookups`, `DefaultRateService`)
 *   is the new-contract form's PREFILL, and its name does not appear anywhere in this
 *   module — not even in prose: `a02-atwil-two-contracts.spec.ts` scans this directory's
 *   raw text for it and fails on any hit, because a JOIN to the defaults table crosses no
 *   module boundary and no spy would ever see it.
 *
 *   **Tags are joined at query time from `tag_membership(subject_kind = 'contract')`.**
 *   PD-33: `employment_contract.tags[]` was deliberately not created, so the read model
 *   is the only place `tags` exists and it cannot drift from the tag screen.
 *
 * Every date column is cast to `::text` in the SELECT list for the reason
 * `person.repository.ts` gives: pg parses a `DATE` into a JS `Date` at UTC midnight, and a
 * business date is a `yyyy-MM-dd` STRING here (CONVENTIONS §3). `NUMERIC` is left alone —
 * it arrives as a decimal string and must stay one (INV-5, `platform/db/pool.ts`).
 */

export type Queryable = Pick<Tx, 'query'>

export type ContractDbRow = {
  id: string
  legal_entity_id: string
  person_id: string
  person_name_ar: string | null
  site_id: string
  site_name_ar: string | null
  department_id: string | null
  department_name_ar: string | null
  work_package_id: string | null
  work_package_name_ar: string | null
  work_package_client_name_ar: string | null
  work_package_commercial_contract_name: string | null
  job_title_id: string
  job_title_ar: string | null
  grade_id: string | null
  contract_type_id: string | null
  attendance_type: AttendanceType
  effective_from: string
  effective_to: string | null
  pay_rate_kind: PayRateKind
  pay_rate: string
  billing_title_id: string | null
  billing_rate: string | null
  overtime_eligible: boolean
  is_primary: boolean
  pay_model_override_id: string | null
  device_work_code: string | null
  supersedes_contract_id: string | null
  status: ContractStatus
  closed_reason_code_id: string | null
  tags: string[]
  created_at: Date | string
}

const CONTRACT_COLUMNS = `
  c.id, c.legal_entity_id, c.person_id, c.site_id, c.department_id, c.work_package_id,
  wp.name AS work_package_name_ar, cl.name_ar AS work_package_client_name_ar,
  ${commercialContractLabelSql('cc', 'cl')} AS work_package_commercial_contract_name,
  p.name_ar AS person_name_ar, s.name_ar AS site_name_ar,
  d.name_ar AS department_name_ar, jt.name_ar AS job_title_ar,
  c.job_title_id, c.grade_id, c.contract_type_id, c.attendance_type,
  c.effective_from::text AS effective_from, c.effective_to::text AS effective_to,
  c.pay_rate_kind, c.pay_rate, c.billing_title_id, c.billing_rate, c.overtime_eligible,
  c.is_primary, c.pay_model_override_id, c.device_work_code, c.supersedes_contract_id,
  c.status, c.closed_reason_code_id, c.created_at
`

const CONTRACT_NAME_JOINS = `
       LEFT JOIN person p ON p.id = c.person_id
       LEFT JOIN site s ON s.id = c.site_id
       LEFT JOIN department d ON d.id = c.department_id
       LEFT JOIN job_title jt ON jt.id = c.job_title_id
       LEFT JOIN work_package wp ON wp.id = c.work_package_id
       LEFT JOIN client cl ON cl.id = wp.client_id
       LEFT JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id`

/**
 * The contract-tag join (PD-10, PD-33), dated like every other membership so that a rule
 * targeting a tag resolves as-of a date rather than as-of now (AD-2). Tag ids land in
 * `tags`, matching the subject vector used by rule resolution.
 */
const TAG_JOIN = (asOfIndex: number): string => `
  LEFT JOIN tag_membership tm
    ON tm.subject_kind = 'contract' AND tm.subject_ref = c.id
   AND tm.valid_from <= $${asOfIndex}::date
   AND (tm.valid_to IS NULL OR $${asOfIndex}::date < tm.valid_to)
  LEFT JOIN tag t ON t.id = tm.tag_id
`

const TAG_AGGREGATE = `
  COALESCE(array_agg(DISTINCT t.id) FILTER (WHERE t.id IS NOT NULL), ARRAY[]::text[]) AS tags
`

/** `[from, to)` — the ONLY liveness predicate in this module. See the header. */
const LIVE_ON = (alias: string, asOfIndex: number): string =>
  `${alias}.effective_from <= $${asOfIndex}::date ` +
  `AND (${alias}.effective_to IS NULL OR $${asOfIndex}::date < ${alias}.effective_to)`

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

export function mapContractRow(row: ContractDbRow): EmploymentContractRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    person_id: row.person_id,
    person_name_ar: row.person_name_ar,
    site_id: row.site_id,
    site_name_ar: row.site_name_ar,
    department_id: row.department_id,
    department_name_ar: row.department_name_ar,
    work_package_id: row.work_package_id,
    work_package_name_ar: row.work_package_name_ar,
    work_package_client_name_ar: row.work_package_client_name_ar,
    work_package_commercial_contract_name: row.work_package_commercial_contract_name,
    job_title_id: row.job_title_id,
    job_title_ar: row.job_title_ar,
    grade_id: row.grade_id,
    contract_type_id: row.contract_type_id,
    attendance_type: row.attendance_type,
    effective_from: row.effective_from,
    effective_to: row.effective_to,
    pay_rate_kind: row.pay_rate_kind,
    pay_rate: row.pay_rate,
    billing_title_id: row.billing_title_id,
    billing_rate: row.billing_rate,
    overtime_eligible: row.overtime_eligible,
    is_primary: row.is_primary,
    pay_model_override_id: row.pay_model_override_id,
    device_work_code: row.device_work_code,
    supersedes_contract_id: row.supersedes_contract_id,
    status: row.status,
    closed_reason_code_id: row.closed_reason_code_id,
    tags: row.tags,
    created_at: toIso(row.created_at),
  }
}

/**
 * The mandatory scope predicate for this entity.
 *
 * ONLY `legal_entity`, and deliberately: `scoped()` fails CLOSED per dimension, so naming
 * `site` here would make every context that grants no site scope — which is every staff
 * context the phase-1 specs build, and `app.asStaff()`'s own — answer with no rows at all.
 * Spec §2.7's client/site/department narrowing arrives with the external-rep portal, which
 * reaches contracts through `PersonService` (`search.ts`) rather than through this file.
 */
const SCOPE_COLUMNS = { legal_entity: 'c.legal_entity_id' } as const

/** By id, no scope predicate — for a row this transaction just wrote itself. */
export async function readContractRow(
  queryable: Queryable,
  id: string,
  asOf: string,
): Promise<ContractDbRow | undefined> {
  const { rows } = await queryable.query<ContractDbRow>(
    `SELECT ${CONTRACT_COLUMNS}, ${TAG_AGGREGATE}
       FROM employment_contract c
       ${CONTRACT_NAME_JOINS}
       ${TAG_JOIN(2)}
      WHERE c.id = $1
      GROUP BY c.id, p.name_ar, s.name_ar, d.name_ar, jt.name_ar, wp.name, cl.name_ar, cc.id`,
    [id, asOf],
  )
  return rows[0]
}

export async function readContractRowOrThrow(
  queryable: Queryable,
  id: string,
  asOf: string,
): Promise<ContractDbRow> {
  const row = await readContractRow(queryable, id, asOf)
  if (!row) throw new Error(`employment contract ${id} does not exist`)
  return row
}

/** Lock the source row before an in-place first-day correction reads its old value. */
export async function lockContractRow(tx: Tx, id: string): Promise<void> {
  await tx.query('SELECT id FROM employment_contract WHERE id = $1 FOR UPDATE', [id])
}

/** N-6's deliberately narrow write: replace only the pay rate on the existing row. */
export async function updateContractPayRate(
  tx: Tx,
  id: string,
  payRate: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE employment_contract
        SET pay_rate = $2::numeric
      WHERE id = $1 AND pay_rate IS DISTINCT FROM $2::numeric
      RETURNING id`,
    [id, payRate],
  )
  return rows.length > 0
}

/** N-6/G-43: a guarded in-place correction of the original contract row's first-day fields. */
export async function updateContractFromStart(
  tx: Tx,
  id: string,
  changes: {
    pay_rate?: string
    work_package_id?: string | null
    grade_id?: string | null
  },
): Promise<boolean> {
  const set: string[] = []
  const differs: string[] = []
  const values: unknown[] = []
  const bind = (value: unknown) => {
    values.push(value)
    return `$${values.length}`
  }
  if (changes.pay_rate !== undefined) {
    const value = bind(changes.pay_rate)
    set.push(`pay_rate = ${value}::numeric`)
    differs.push(`pay_rate IS DISTINCT FROM ${value}::numeric`)
  }
  if (changes.work_package_id !== undefined) {
    const value = bind(changes.work_package_id)
    set.push(`work_package_id = ${value}::text`)
    differs.push(`work_package_id IS DISTINCT FROM ${value}::text`)
  }
  if (changes.grade_id !== undefined) {
    const value = bind(changes.grade_id)
    set.push(`grade_id = ${value}::text`)
    differs.push(`grade_id IS DISTINCT FROM ${value}::text`)
  }
  if (set.length === 0) return false
  const idBind = bind(id)
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE employment_contract SET ${set.join(', ')}
      WHERE id = ${idBind} AND (${differs.join(' OR ')})
      RETURNING id`,
    values,
  )
  return rows.length > 0
}

/** A device-code correction changes one identity field on the existing contract row. */
export async function updateContractDeviceWorkCode(
  tx: Tx,
  id: string,
  deviceWorkCode: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE employment_contract
        SET device_work_code = $2
      WHERE id = $1 AND device_work_code IS DISTINCT FROM $2
      RETURNING id`,
    [id, deviceWorkCode],
  )
  return rows.length > 0
}

/** By id, THROUGH `scoped()`: a row outside the caller's legal entity is no row at all. */
export async function readScopedContractRowOrThrow(
  queryable: Queryable,
  id: string,
  asOf: string,
  ctx: ScopeContext,
): Promise<ContractDbRow> {
  const query = scoped(
    {
      text: `SELECT ${CONTRACT_COLUMNS}, ${TAG_AGGREGATE}
               FROM employment_contract c
               ${CONTRACT_NAME_JOINS}
               ${TAG_JOIN(2)}
              WHERE c.id = $1`,
      values: [id, asOf],
    },
    ctx,
    SCOPE_COLUMNS,
  )
  const { rows } = await queryable.query<ContractDbRow>(
    `${query.text} GROUP BY c.id, p.name_ar, s.name_ar, d.name_ar, jt.name_ar, wp.name, cl.name_ar, cc.id`,
    query.values,
  )
  const row = rows[0]
  if (!row) throw new Error(`employment contract ${id} does not exist`)
  return row
}

/**
 * `GET /persons/{id}/contracts?as_of=` — every contract of one man live on the date, with
 * its contract tags joined. Ordered by `effective_from` so a person's file reads as a
 * timeline rather than as whatever the planner happened to produce.
 */
export async function listContractsForPerson(
  queryable: Queryable,
  personId: string,
  asOf: string,
  ctx: ScopeContext,
): Promise<ContractDbRow[]> {
  const base = {
    text: `SELECT ${CONTRACT_COLUMNS}, ${TAG_AGGREGATE}
             FROM employment_contract c
             ${CONTRACT_NAME_JOINS}
             ${TAG_JOIN(2)}
            WHERE c.person_id = $1 AND ${LIVE_ON('c', 2)}`,
    values: [personId, asOf] as unknown[],
  }
  const query = scoped(base, ctx, SCOPE_COLUMNS)
  const { rows } = await queryable.query<ContractDbRow>(
    `${query.text} GROUP BY c.id, p.name_ar, s.name_ar, d.name_ar, jt.name_ar, wp.name, cl.name_ar, cc.id ORDER BY c.effective_from, c.id`,
    query.values,
  )
  return rows
}

export type ContractListFilter = {
  personId?: string
  siteId?: string
  departmentId?: string
  workPackageId?: string
  asOf: string
  limit: number
  offset: number
}

export type ContractListPage = { rows: ContractDbRow[]; totalRowCount: number }

export type PersonContractListPage = {
  rows: ContractDbRow[]
  totalRowCount: number
  activeCount: number
}

function pageContractRows(
  query: { text: string; values: unknown[] },
  orderBy: string,
  includeActiveCount: boolean,
): string {
  const qualifyOrder = (alias: string): string =>
    orderBy
      .split(',')
      .map((part) => {
        const [column, direction] = part.trim().split(/\s+/)
        return `${alias}.${column}${direction ? ` ${direction}` : ''}`
      })
      .join(', ')
  const limitIndex = query.values.length + 1
  const offsetIndex = query.values.length + 2
  const active = includeActiveCount
    ? ", count(*) FILTER (WHERE status = 'active')::int AS active_count"
    : ''
  const activeSelect = includeActiveCount ? ', aggregate.active_count' : ''
  return `
    WITH filtered AS MATERIALIZED (
      ${query.text}
      GROUP BY c.id, p.name_ar, s.name_ar, d.name_ar, jt.name_ar, wp.name, cl.name_ar, cc.id
    ),
    aggregate AS (
      SELECT count(*)::int AS total_row_count${active}
      FROM filtered
    ),
    page AS (
      SELECT filtered.*, TRUE AS __paged_list_row_present
      FROM filtered
      ORDER BY ${qualifyOrder('filtered')}
      LIMIT $${limitIndex} OFFSET $${offsetIndex}
    )
    SELECT page.*, aggregate.total_row_count${activeSelect}
      FROM aggregate
      LEFT JOIN page ON true
     ORDER BY ${qualifyOrder('page')}
  `
}

export async function listContractsForPersonPage(
  queryable: Queryable,
  personId: string,
  asOf: string,
  ctx: ScopeContext,
  page: { limit: number; offset: number },
): Promise<PersonContractListPage> {
  const base = {
    text: `SELECT ${CONTRACT_COLUMNS}, ${TAG_AGGREGATE}
             FROM employment_contract c
             ${CONTRACT_NAME_JOINS}
             ${TAG_JOIN(2)}
            WHERE c.person_id = $1 AND ${LIVE_ON('c', 2)}`,
    values: [personId, asOf] as unknown[],
  }
  const query = scoped(base, ctx, SCOPE_COLUMNS)
  const { rows } = await queryable.query<ContractDbRow & {
    __paged_list_row_present?: boolean
    total_row_count?: number
    active_count?: number
  }>(pageContractRows(query, 'effective_from, id', true), [...query.values, page.limit, page.offset])
  const first = rows[0]
  return {
    rows: rows.filter((row) => row.__paged_list_row_present === true),
    totalRowCount: Number(first?.total_row_count ?? 0),
    activeCount: Number(first?.active_count ?? 0),
  }
}

/**
 * The same rows read from the ORG side — a site's or a department's live headcount (A3,
 * A4). The aggregate CTE is evaluated after grouping and before the page, so it spans
 * the whole filtered set and never the page (INV-9, CONVENTIONS §4).
 */
export async function listContracts(
  queryable: Queryable,
  filter: ContractListFilter,
  ctx: ScopeContext,
): Promise<ContractListPage> {
  const values: unknown[] = [filter.asOf]
  const asOfIdx = 1
  const conditions: string[] = [LIVE_ON('c', asOfIdx)]

  const named: ReadonlyArray<readonly [string | undefined, string]> = [
    [filter.personId, 'c.person_id'],
    [filter.siteId, 'c.site_id'],
    [filter.departmentId, 'c.department_id'],
    [filter.workPackageId, 'c.work_package_id'],
  ]
  for (const [value, column] of named) {
    if (value === undefined) continue
    values.push(value)
    conditions.push(`${column} = $${values.length}`)
  }

  const base = {
    text: `SELECT ${CONTRACT_COLUMNS}, ${TAG_AGGREGATE}
             FROM employment_contract c
             ${CONTRACT_NAME_JOINS}
             ${TAG_JOIN(asOfIdx)}
            WHERE ${conditions.join(' AND ')}`,
    values,
  }
  const query = scoped(base, ctx, SCOPE_COLUMNS)

  const { rows } = await queryable.query<ContractDbRow & {
    __paged_list_row_present?: boolean
    total_row_count?: number
  }>(
    pageContractRows(query, 'person_id, effective_from, id', false),
    [...query.values, filter.limit, filter.offset],
  )
  return {
    rows: rows.filter((row) => row.__paged_list_row_present === true),
    totalRowCount: Number(rows[0]?.total_row_count ?? 0),
  }
}

/**
 * Every OTHER contract of the same person whose range intersects `[from, to)`.
 *
 * This is E-3's amber `Callout` and not a refusal: many concurrent contracts per person is
 * the NORMAL case (FR-EMP-2). عتويل holds two at one site with different titles (A2) and
 * زيد a شهري and a يوميات at two sites on the same day (A3). Only the same
 * (person, site, department, title) overlap is refused, and by
 * `employment_contract_no_same_post_overlap` rather than by a service check.
 */
export async function findOverlappingContracts(
  queryable: Queryable,
  args: { personId: string; excludeId: string; from: string; to: string | null },
): Promise<Array<{ id: string; site_id: string }>> {
  const { rows } = await queryable.query<{ id: string; site_id: string }>(
    `SELECT c.id, c.site_id
       FROM employment_contract c
      WHERE c.person_id = $1
        AND c.id <> $2
        AND daterange(c.effective_from, c.effective_to, '[)')
            && daterange($3::date, $4::date, '[)')
      ORDER BY c.effective_from, c.id`,
    [args.personId, args.excludeId, args.from, args.to],
  )
  return rows
}

export type ContractOverlapDbRow = {
  /** The row the badge hangs on — one of the ids the caller handed in. */
  subject_id: string
  id: string
  same_site: boolean
  site_id: string
  site_name_ar: string | null
  department_name_ar: string | null
  job_title_ar: string | null
  effective_from: string
  effective_to: string | null
}

/**
 * `findOverlappingContracts` asked of a whole PAGE at once — the same `&&` over
 * `daterange(effective_from, effective_to, '[)')`, the same "other contract of the same
 * person", and the same site comparison that decides A2's shape from A3's. It exists
 * because E-3's row badge must come off the STORED rows on every read, and a read that
 * asked the single-row function once per row would put a query per contract on the list
 * path.
 *
 * The `&&` and not an `as_of` test, deliberately: two rows can be live on the SAME day
 * without either being live on the day the operator happens to be looking at, and a
 * badge that appeared only while you stood on the right date is the disappearing warning
 * this replaces.
 *
 * `scoped()` binds the OTHER contract (`c`) and not the anchor: the anchor arrives from a
 * query that was already scoped, and an overlap in a legal entity the caller cannot read
 * must not be nameable through a row he can.
 */
export async function findOverlapsForContracts(
  queryable: Queryable,
  contractIds: readonly string[],
  ctx: ScopeContext,
): Promise<ContractOverlapDbRow[]> {
  if (contractIds.length === 0) return []
  const base = {
    text: `SELECT anchor.id AS subject_id, c.id,
                  (c.site_id = anchor.site_id) AS same_site,
                  c.site_id, s.name_ar AS site_name_ar,
                  d.name_ar AS department_name_ar, jt.name_ar AS job_title_ar,
                  c.effective_from::text AS effective_from,
                  c.effective_to::text AS effective_to
             FROM employment_contract anchor
             JOIN employment_contract c
               ON c.person_id = anchor.person_id
              AND c.id <> anchor.id
              AND daterange(c.effective_from, c.effective_to, '[)')
                  && daterange(anchor.effective_from, anchor.effective_to, '[)')
             LEFT JOIN site s ON s.id = c.site_id
             LEFT JOIN department d ON d.id = c.department_id
             LEFT JOIN job_title jt ON jt.id = c.job_title_id
            WHERE anchor.id = ANY($1::text[])`,
    values: [[...contractIds]] as unknown[],
  }
  const query = scoped(base, ctx, SCOPE_COLUMNS)
  const { rows } = await queryable.query<ContractOverlapDbRow>(
    `${query.text} ORDER BY anchor.id, c.effective_from, c.id`,
    query.values,
  )
  return rows
}

/** The row `employment_contract_no_same_post_overlap` refused, read back so the 409 can name it. */
export async function findSamePostOverlap(
  queryable: Queryable,
  args: {
    personId: string
    siteId: string
    departmentId: string | null
    jobTitleId: string
    from: string
    to: string | null
  },
): Promise<string | undefined> {
  const { rows } = await queryable.query<{ id: string }>(
    `SELECT c.id
       FROM employment_contract c
      WHERE c.person_id = $1
        AND c.site_id = $2
        AND COALESCE(c.department_id, '') = COALESCE($3::text, '')
        AND c.job_title_id = $4
        AND daterange(c.effective_from, c.effective_to, '[)')
            && daterange($5::date, $6::date, '[)')
      LIMIT 1`,
    [args.personId, args.siteId, args.departmentId, args.jobTitleId, args.from, args.to],
  )
  return rows[0]?.id
}

export async function readPersonStatus(
  queryable: Queryable,
  personId: string,
  legalEntityId: string,
): Promise<string | undefined> {
  const { rows } = await queryable.query<{ status: string }>(
    'SELECT status FROM person WHERE id = $1 AND legal_entity_id = $2',
    [personId, legalEntityId],
  )
  return rows[0]?.status
}

export type InsertContractInput = {
  legalEntityId: string
  id: string
  personId: string
  siteId: string
  departmentId: string | null
  workPackageId: string | null
  jobTitleId: string
  gradeId: string | null
  contractTypeId: string | null
  attendanceType: AttendanceType
  effectiveFrom: string
  effectiveTo: string | null
  payRateKind: PayRateKind
  /** A decimal STRING all the way to the driver; `::numeric` is the only conversion. */
  payRate: string
  billingTitleId: string | null
  billingRate: string | null
  overtimeEligible: boolean
  isPrimary: boolean
  payModelOverrideId: string | null
  deviceWorkCode: string | null
  supersedesContractId: string | null
  createdBy: string
}

export async function insertContract(tx: Tx, input: InsertContractInput): Promise<void> {
  await tx.query(
    `INSERT INTO employment_contract
       (id, legal_entity_id, person_id, site_id, department_id, work_package_id, job_title_id, grade_id,
        contract_type_id, attendance_type, effective_from, effective_to, pay_rate_kind,
        pay_rate, billing_title_id, billing_rate, overtime_eligible, is_primary,
        pay_model_override_id, device_work_code, supersedes_contract_id, created_by)
     VALUES ($1, $22, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11::date, $12, $13::numeric,
             $14, $15::numeric, $16, $17, $18, $19, $20, $21)`,
    [
      input.id,
      input.personId,
      input.siteId,
      input.departmentId,
      input.workPackageId,
      input.jobTitleId,
      input.gradeId,
      input.contractTypeId,
      input.attendanceType,
      input.effectiveFrom,
      input.effectiveTo,
      input.payRateKind,
      input.payRate,
      input.billingTitleId,
      input.billingRate,
      input.overtimeEligible,
      input.isPrimary,
      input.payModelOverrideId,
      input.deviceWorkCode,
      input.supersedesContractId,
      input.createdBy,
      input.legalEntityId,
    ],
  )
}

/**
 * Closes a row at `effectiveTo` — the first day it is NOT live, `[from, to)` like
 * everywhere else (PD-39: A7's «gone by July» is `2026-07-01`, not `2026-06-30`).
 *
 * `status = 'ended'` goes with it, and that is what releases the `is_primary` slot:
 * `employment_contract_one_primary` is partial on `is_primary AND status = 'active'`,
 * scoped to the status rather than to a date because a partial index predicate must be
 * IMMUTABLE (0106's own note).
 */
export async function closeContractRow(
  tx: Tx,
  id: string,
  effectiveTo: string,
  reasonCodeId: string | null,
): Promise<void> {
  await tx.query(
    `UPDATE employment_contract
        SET effective_to = $2::date,
            status = 'ended',
            closed_reason_code_id = COALESCE($3, closed_reason_code_id)
      WHERE id = $1`,
    [id, effectiveTo, reasonCodeId],
  )
}

/**
 * E2E-R02-016 — an amendment's successor takes over the person's DAYS from `effective_from`.
 *
 * `attendance_record`, `punch_pair`, `day_classification` and the roster (`pattern_assignment`) are all keyed by `employment_contract_id` (`billing_classification` is too, but it is the billing
 * module's own derived table — the app role holds no UPDATE on it and billing re-derives it
 * from the attendance record). `amend()` used to
 * close the predecessor and insert the successor and touch none of them, so an amendment
 * effective on the 1st of a month with attendance already captured left the successor with
 * zero days: payroll priced basic = 0 (and still charged social security → negative net).
 * `[from, to)` is the split: a day on or after `effective_from` belongs to the successor,
 * an earlier one stays with the predecessor. The caller has already refused a closed
 * month over that span (`assertNoClosedPeriodOver`), so no frozen row moves.
 *
 * The roster is split, not moved: an assignment straddling the boundary keeps its earlier
 * part on the predecessor (`valid_to = effective_from`) and a copy from the boundary goes to
 * the successor; one that starts on/after the boundary moves whole. The assignment's
 * `department_id` must equal its contract's (0200's guard), hence the successor's.
 */
export async function moveDaysToSuccessor(
  tx: Tx,
  input: {
    predecessorId: string
    successorId: string
    successorDepartmentId: string | null
    from: string
  },
): Promise<void> {
  const { predecessorId, successorId, from } = input
  const { rows: daysBeforeMove } = await tx.query<{
    id: string
    legal_entity_id: string
    department_id: string | null
    entry_date: string
  }>(
    `SELECT id, legal_entity_id, department_id, entry_date::text AS entry_date
       FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date >= $2::date
      ORDER BY id FOR UPDATE`,
    [predecessorId, from],
  )
  for (const table of [
    'attendance_record',
    'punch_pair',
    'day_classification',
  ]) {
    await tx.query(
      `UPDATE ${table} SET employment_contract_id = $2
        WHERE employment_contract_id = $1 AND entry_date >= $3::date`,
      [predecessorId, successorId, from],
    )
  }
  // A re-keyed record takes the successor's department (record-upsert's own rule: a record's
  // department is its contract's). Left behind, the record and its contract would name two
  // departments, and the frozen-month checks — some keyed on the record's department, some on
  // the contract's — would disagree about which accounting period the day belongs to.
  await tx.query(
    `UPDATE attendance_record SET department_id = $2
      WHERE employment_contract_id = $1 AND entry_date >= $3::date
        AND department_id IS DISTINCT FROM $2`,
    [successorId, input.successorDepartmentId, from],
  )
  // Assignments that start on/after the boundary move whole.
  await tx.query(
    `UPDATE pattern_assignment
        SET employment_contract_id = $2, department_id = $4
      WHERE employment_contract_id = $1 AND valid_from >= $3::date`,
    [predecessorId, successorId, from, input.successorDepartmentId],
  )
  // A straddling assignment: copy the tail to the successor, then cut the original.
  await tx.query(
    `INSERT INTO pattern_assignment
       (id, person_id, employment_contract_id, department_id, roster_pattern_id,
        valid_from, valid_to, reason, flip_event_id, created_by)
     SELECT 'PA' || substr(md5(pa.id || $2), 1, 24), pa.person_id, $2, $4, pa.roster_pattern_id,
            $3::date, pa.valid_to, pa.reason, pa.flip_event_id, pa.created_by
       FROM pattern_assignment pa
      WHERE pa.employment_contract_id = $1 AND pa.valid_from < $3::date
        AND (pa.valid_to IS NULL OR pa.valid_to > $3::date)`,
    [predecessorId, successorId, from, input.successorDepartmentId],
  )
  await tx.query(
    `UPDATE pattern_assignment SET valid_to = $2::date
      WHERE employment_contract_id = $1 AND valid_from < $2::date
        AND (valid_to IS NULL OR valid_to > $2::date)`,
    [predecessorId, from],
  )
  if (daysBeforeMove.length > 0) {
    const legalEntityId = daysBeforeMove[0]!.legal_entity_id
    const sheetKeys = new Map<string, { departmentId: string; sheetDate: string }>()
    for (const day of daysBeforeMove) {
      if (day.department_id !== null) {
        sheetKeys.set(`${day.department_id}|${day.entry_date}`, {
          departmentId: day.department_id,
          sheetDate: day.entry_date,
        })
      }
      if (input.successorDepartmentId !== null) {
        sheetKeys.set(`${input.successorDepartmentId}|${day.entry_date}`, {
          departmentId: input.successorDepartmentId,
          sheetDate: day.entry_date,
        })
      }
    }
    await contractDaysMovedHooks.run({
      tx,
      legalEntityId,
      attendanceRecordIds: daysBeforeMove.map((day) => day.id),
      sheetKeys: [...sheetKeys.values()],
    })
  }
}

/**
 * E2E-R02-021 — an amendment's successor takes over the contract's RECURRING ALLOWANCES and
 * its dated leave requests, as `moveDaysToSuccessor` does for the days.
 *
 * `contract_allowance` and `leave_request` are keyed by `employment_contract_id`; `amend()`
 * used to leave both on the ended predecessor, so the run after an amendment dropped the
 * person's +30 allowance and priced leave against a contract that no longer covered its days.
 *
 *   · an allowance window that has not started by `from` moves whole;
 *   · a window that straddles `from` is SPLIT at it, exactly as the roster is: the predecessor
 *     keeps `[valid_from, from)` (its own days) and the successor gets a copy
 *     `[from, valid_to)` — same scope, amount, catalogue link, reason, note, author. The
 *     calculator prices the two parts as ONE figure shared by the days each covers
 *     (`allowances/calculator.ts` `segmentsOf`), so the boundary month pays it once;
 *   · a leave request that starts on/after `from` moves whole. One that straddles `from`
 *     stays where it is (its `days`/`tier_applied` are per request, not per day).
 *
 * `billing_classification` is deliberately NOT touched (the app role has no UPDATE on it):
 * billing's writer compares `employment_contract_id` against the re-keyed `day_classification`
 * and supersedes + re-inserts a row whose contract changed.
 */
export async function moveAllowancesAndLeaveToSuccessor(
  tx: Tx,
  input: { predecessorId: string; successorId: string; from: string },
): Promise<{ copiedAllowanceIds: string[]; movedAllowances: number; movedLeaveRequests: number }> {
  const { predecessorId, successorId, from } = input
  const moved = await tx.query(
    `UPDATE contract_allowance SET employment_contract_id = $2
      WHERE employment_contract_id = $1 AND valid_from >= $3::date
        AND voided_at IS NULL`,
    [predecessorId, successorId, from],
  )
  const copied = await tx.query<{ id: string }>(
    `INSERT INTO contract_allowance
       (id, legal_entity_id, employment_contract_id, allowance_type_id, scope, amount,
        valid_from, valid_to, reason_code_id, note, created_by)
     SELECT 'CA' || substr(md5(a.id || $2), 1, 24), a.legal_entity_id, $2, a.allowance_type_id,
            a.scope, a.amount, $3::date, a.valid_to, a.reason_code_id, a.note, a.created_by
       FROM contract_allowance a
      WHERE a.employment_contract_id = $1 AND a.valid_from < $3::date
        AND a.voided_at IS NULL
        AND (a.valid_to IS NULL OR a.valid_to > $3::date)
    RETURNING id`,
    [predecessorId, successorId, from],
  )
  await tx.query(
    `UPDATE contract_allowance SET valid_to = $2::date
      WHERE employment_contract_id = $1 AND valid_from < $2::date
        AND voided_at IS NULL
        AND (valid_to IS NULL OR valid_to > $2::date)`,
    [predecessorId, from],
  )
  const leave = await tx.query(
    `UPDATE leave_request SET employment_contract_id = $2
      WHERE employment_contract_id = $1 AND from_date >= $3::date`,
    [predecessorId, successorId, from],
  )
  return {
    copiedAllowanceIds: copied.rows.map((row) => row.id),
    movedAllowances: moved.rowCount ?? 0,
    movedLeaveRequests: leave.rowCount ?? 0,
  }
}

/** Clears every OTHER live primary of the person, so the 0106 partial index has one row. */
export async function clearOtherPrimaries(
  tx: Tx,
  personId: string,
  keepContractId: string | null,
): Promise<void> {
  await tx.query(
    `UPDATE employment_contract
        SET is_primary = false
      WHERE person_id = $1 AND is_primary AND status = 'active'
        AND ($2::text IS NULL OR id <> $2)`,
    [personId, keepContractId],
  )
}

export async function markPrimary(tx: Tx, id: string): Promise<void> {
  await tx.query('UPDATE employment_contract SET is_primary = true WHERE id = $1', [id])
}

/** The `person.primary_contract_id` mirror the 0106 index and FK exist to keep honest. */
export async function setPersonPrimaryContract(
  tx: Tx,
  personId: string,
  contractId: string | null,
): Promise<void> {
  await tx.query('UPDATE person SET primary_contract_id = $2 WHERE id = $1', [
    personId,
    contractId,
  ])
}

// ------------------------------------------------------------ contract allowance
//
// The recurring allowance a contract carries (0513, PD-371; the E-3 write path is 0736,
// E2E-R02-003). `scope` is the §2.8 formula — the operator's «type» on E-3 — and the
// amount is a decimal STRING all the way to the driver (INV-5). `allowance_type_id` is an
// optional A-6 catalogue link and is NULL for rows E-3 writes.

export type ContractAllowanceDbRow = {
  id: string
  employment_contract_id: string
  allowance_type_id: string | null
  scope: string
  amount: string
  valid_from: string
  valid_to: string | null
  note: string | null
  created_by: string | null
  created_at: Date | string
  voided_at: Date | string | null
  voided_by: string | null
  void_reason: string | null
}

const ALLOWANCE_COLUMNS = `
  a.id, a.employment_contract_id, a.allowance_type_id, a.scope, a.amount,
  a.valid_from::text AS valid_from, a.valid_to::text AS valid_to,
  a.note, a.created_by, a.created_at,
  a.voided_at, a.voided_by, a.void_reason
`

export function mapContractAllowanceRow(row: ContractAllowanceDbRow): ContractAllowanceReadRow {
  return {
    id: row.id,
    employment_contract_id: row.employment_contract_id,
    allowance_type_id: row.allowance_type_id,
    scope: row.scope as ContractAllowanceScope,
    amount: row.amount,
    valid_from: row.valid_from,
    valid_to: row.valid_to,
    note: row.note,
    created_by: row.created_by,
    created_at: toIso(row.created_at),
    voided_at: row.voided_at === null ? null : toIso(row.voided_at),
    voided_by: row.voided_by,
    void_reason: row.void_reason,
  }
}

/** Every allowance window of a contract, ended ones included, so E-3 can show history. */
export async function listContractAllowances(
  queryable: Queryable,
  contractId: string,
): Promise<ContractAllowanceDbRow[]> {
  const { rows } = await queryable.query<ContractAllowanceDbRow>(
    `SELECT ${ALLOWANCE_COLUMNS}
       FROM contract_allowance a
      WHERE a.employment_contract_id = $1
      ORDER BY a.valid_from, a.id`,
    [contractId],
  )
  return rows
}

export async function readContractAllowance(
  queryable: Queryable,
  id: string,
): Promise<ContractAllowanceDbRow | undefined> {
  const { rows } = await queryable.query<ContractAllowanceDbRow>(
    `SELECT ${ALLOWANCE_COLUMNS} FROM contract_allowance a WHERE a.id = $1`,
    [id],
  )
  return rows[0]
}

export async function readContractAllowanceOrThrow(
  queryable: Queryable,
  id: string,
): Promise<ContractAllowanceDbRow> {
  const row = await readContractAllowance(queryable, id)
  if (!row) throw new Error(`contract allowance ${id} does not exist`)
  return row
}

export type InsertContractAllowanceInput = {
  id: string
  contractId: string
  /** NULL for E-3 rows with no catalogue link. */
  allowanceTypeId: string | null
  scope: string
  /** A decimal STRING; `::numeric` is the only conversion. */
  amount: string
  validFrom: string
  validTo: string | null
  note: string | null
  createdBy: string
}

export async function insertContractAllowance(
  tx: Tx,
  input: InsertContractAllowanceInput,
): Promise<void> {
  await tx.query(
    `INSERT INTO contract_allowance
       (id, employment_contract_id, allowance_type_id, scope, amount, valid_from, valid_to,
        note, created_by)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::date, $7::date, $8, $9)`,
    [
      input.id,
      input.contractId,
      input.allowanceTypeId,
      input.scope,
      input.amount,
      input.validFrom,
      input.validTo,
      input.note,
      input.createdBy,
    ],
  )
}

/**
 * Ends a window at `validTo` — the first day it is NOT live, `[from, to)` like every other
 * dated row (PD-39). A rate change is a new window rather than an edit (AD-2), so this is
 * used by both `end` and `amend` (which closes and opens in one transaction).
 */
export async function closeContractAllowance(
  tx: Tx,
  id: string,
  validTo: string,
): Promise<void> {
  await tx.query('UPDATE contract_allowance SET valid_to = $2::date WHERE id = $1', [id, validTo])
}

/** G-82: retain the dated window and record an irreversible, audited void marker. */
export async function voidContractAllowance(
  tx: Tx,
  id: string,
  input: { actorId: string; reason: string },
): Promise<void> {
  await tx.query(
    `UPDATE contract_allowance
        SET voided_at = now(), voided_by = $2, void_reason = $3
      WHERE id = $1 AND voided_at IS NULL`,
    [id, input.actorId, input.reason],
  )
}

/**
 * An existing window of the SAME contract and scope whose `[valid_from, valid_to)`
 * intersects `[from, to)`, excluding the row an amendment is about to close. The database
 * backs this with `contract_allowance_scope_no_overlap` (0736); the read exists so the
 * refusal can NAME the other window rather than surface a raw 23P01.
 */
export async function findOverlappingAllowance(
  queryable: Queryable,
  args: { contractId: string; scope: string; from: string; to: string | null; excludeId?: string },
): Promise<{ id: string; valid_from: string; valid_to: string | null; amount: string } | undefined> {
  const { rows } = await queryable.query<{
    id: string
    valid_from: string
    valid_to: string | null
    amount: string
  }>(
    `SELECT a.id, a.valid_from::text AS valid_from, a.valid_to::text AS valid_to, a.amount
       FROM contract_allowance a
      WHERE a.employment_contract_id = $1
        AND a.scope = $2
        AND a.voided_at IS NULL
        AND ($5::text IS NULL OR a.id <> $5)
        AND daterange(a.valid_from, a.valid_to, '[)')
            && daterange($3::date, $4::date, '[)')
      ORDER BY a.valid_from, a.id
      LIMIT 1`,
    [args.contractId, args.scope, args.from, args.to, args.excludeId ?? null],
  )
  return rows[0]
}
