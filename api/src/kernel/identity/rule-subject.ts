import type { AttendanceType, TargetingSubject } from '@tajwal/contracts'
import type { Queryable } from './person.repository.js'
import { commercialContractSql, tagCodesLateralSql } from './subject-vector.js'

/**
 * The runtime targeting subject — ONE builder for every resolution made about an
 * employment contract on a date (the attendance-policy review, 24 Sep 2026).
 *
 * WHY IT EXISTS. Before it, eleven call sites each assembled a `TargetingSubject` by hand,
 * and none of the operations or payroll ones carried `commercial_contract`, several dropped
 * `client`, and every one of them passed `tags: []`. The completeness check's cohort source
 * (`cohort-source.ts`) projects all three, so a rule targeted at a commercial contract or a
 * tag was CERTIFIED complete and then never matched at run time — it silently lost to the
 * next rule down the scope chain. That is the exact «validates a winner that is not the
 * run-time winner» failure PRD §4.6 names. The two derived attributes now come from the
 * same SQL as the cohort source (`subject-vector.ts`), evaluated on the one day asked about.
 *
 * PLACEMENT. A contract-level caller (payroll, leave, a flip preview) resolves against the
 * contract's own site/department/work package. A record-level caller resolves against where
 * the RECORD was worked — `attendance_record` carries its own site, department and work
 * package, and the classification runner has always read those — so `recordSubjects` takes
 * the placement off the record. Billing passes the commercial contract its statement
 * lineage names (`commercialContractId`), which then also decides the client.
 *
 * An absent attribute is an OMITTED key, never `null` (PD-22: an absent attribute satisfies
 * a negative condition, and the compiler tests `=== undefined`).
 */

export type SubjectPlacement = {
  siteId: string
  departmentId: string | null
  workPackageId: string | null
}

export type ContractSubjectKey = {
  employmentContractId: string
  /** The business date the resolution is as-of (`yyyy-MM-dd`). */
  date: string
  /** Where the work happened when it is not the contract's own placement. */
  placement?: SubjectPlacement
  /** Billing lineage names its commercial contract directly; it wins over the derived one. */
  commercialContractId?: string | null
}

type SubjectDbRow = {
  ord: number
  legal_entity: string
  client: string | null
  commercial_contract: string | null
  site: string
  department: string | null
  contract_type: string | null
  attendance_type: AttendanceType | null
  job_title: string | null
  grade: string | null
  nationality: string | null
  fingerprint_exempt: boolean
  person_id: string
  tags: string[] | null
}

const SUBJECTS_SQL = `
  WITH k AS (
    SELECT *
      FROM unnest($1::text[], $2::date[], $3::boolean[], $4::text[], $5::text[], $6::text[], $7::text[])
           WITH ORDINALITY
           AS k(contract_id, on_date, placed, site_id, department_id, work_package_id,
                commercial_contract_id, ord)
  )
  SELECT k.ord::int                                                        AS ord,
         le.code                                                           AS legal_entity,
         COALESCE(named_cc.client_id, s.client_id)                         AS client,
         COALESCE(k.commercial_contract_id,
                  ${commercialContractSql('wp', 's', 'k.on_date', '(k.on_date + 1)')})
                                                                           AS commercial_contract,
         s.id                                                              AS site,
         CASE WHEN k.placed THEN k.department_id ELSE c.department_id END  AS department,
         c.contract_type_id                                                AS contract_type,
         c.attendance_type                                                 AS attendance_type,
         c.job_title_id                                                    AS job_title,
         c.grade_id                                                        AS grade,
         p.nationality_id                                                  AS nationality,
         p.fingerprint_exempt                                              AS fingerprint_exempt,
         p.id                                                              AS person_id,
         tg.codes                                                          AS tags
    FROM k
    JOIN employment_contract c ON c.id = k.contract_id
    JOIN person p ON p.id = c.person_id
    JOIN legal_entity le ON le.id = c.legal_entity_id
    JOIN site s ON s.id = CASE WHEN k.placed THEN k.site_id ELSE c.site_id END
    LEFT JOIN work_package wp
      ON wp.id = CASE WHEN k.placed THEN k.work_package_id ELSE c.work_package_id END
    LEFT JOIN commercial_contract named_cc ON named_cc.id = k.commercial_contract_id
    ${tagCodesLateralSql('tg', 'c.id', 'p.id', 'k.on_date', '(k.on_date + 1)')}
`

function subjectOf(row: SubjectDbRow, date: string): TargetingSubject {
  const subject: TargetingSubject = {
    legal_entity: row.legal_entity,
    site: row.site,
    fingerprint_exempt: row.fingerprint_exempt,
    person_id: row.person_id,
    tags: [...(row.tags ?? [])].toSorted(),
    date,
  }
  if (row.client !== null) subject.client = row.client
  if (row.commercial_contract !== null) subject.commercial_contract = row.commercial_contract
  if (row.department !== null) subject.department = row.department
  if (row.contract_type !== null) subject.contract_type = row.contract_type
  if (row.attendance_type !== null) subject.attendance_type = row.attendance_type
  if (row.job_title !== null) subject.job_title = row.job_title
  if (row.grade !== null) subject.grade = row.grade
  if (row.nationality !== null) subject.nationality = row.nationality
  return subject
}

/**
 * One subject per key, in the keys' order, in ONE statement; `undefined` where the key's
 * contract does not exist. Set-oriented so a run over a department-month adds one query,
 * not one per record.
 */
export async function contractSubjects(
  q: Queryable,
  keys: readonly ContractSubjectKey[],
): Promise<Array<TargetingSubject | undefined>> {
  if (keys.length === 0) return []
  const { rows } = await q.query<SubjectDbRow>(SUBJECTS_SQL, [
    keys.map((key) => key.employmentContractId),
    keys.map((key) => key.date),
    keys.map((key) => key.placement !== undefined),
    keys.map((key) => key.placement?.siteId ?? null),
    keys.map((key) => key.placement?.departmentId ?? null),
    keys.map((key) => key.placement?.workPackageId ?? null),
    keys.map((key) => key.commercialContractId ?? null),
  ])
  const out: Array<TargetingSubject | undefined> = keys.map(() => undefined)
  for (const row of rows) {
    const index = row.ord - 1
    const key = keys[index]
    if (key) out[index] = subjectOf(row, key.date)
  }
  return out
}

export async function contractSubject(
  q: Queryable,
  key: ContractSubjectKey,
): Promise<TargetingSubject | undefined> {
  const [subject] = await contractSubjects(q, [key])
  return subject
}

/**
 * The subject of each attendance record, on its own entry date and at its own placement
 * (site, department, work package). Keyed by record id; a missing record is absent.
 */
export async function recordSubjects(
  q: Queryable,
  recordIds: readonly string[],
): Promise<Map<string, TargetingSubject>> {
  const out = new Map<string, TargetingSubject>()
  if (recordIds.length === 0) return out
  const { rows } = await q.query<{
    id: string
    employment_contract_id: string
    entry_date: string
    site_id: string
    department_id: string | null
    work_package_id: string | null
  }>(
    `SELECT id, employment_contract_id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
            site_id, department_id, work_package_id
       FROM attendance_record
      WHERE id = ANY($1::text[])`,
    [[...new Set(recordIds)]],
  )
  const subjects = await contractSubjects(
    q,
    rows.map((row) => ({
      employmentContractId: row.employment_contract_id,
      date: row.entry_date,
      placement: { siteId: row.site_id, departmentId: row.department_id, workPackageId: row.work_package_id },
    })),
  )
  rows.forEach((row, index) => {
    const subject = subjects[index]
    if (subject) out.set(row.id, subject)
  })
  return out
}

export async function recordSubject(q: Queryable, recordId: string): Promise<TargetingSubject | undefined> {
  return (await recordSubjects(q, [recordId])).get(recordId)
}
