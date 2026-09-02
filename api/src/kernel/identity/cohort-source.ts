import type { AttendanceType, TargetingSubject } from '@tajwal/contracts'
import { appPool } from '../../platform/db/pool.js'
import type { CohortSource } from '../rules/index.js'
import type { Queryable } from './person.repository.js'

/**
 * `ContractCohortSource` — phase-1 spec §2.6, replacing phase 0's `SeedCohortSource`
 * (P1-T07).
 *
 * ```
 * enumerate(period):
 *     SELECT DISTINCT legal_entity_id, client_id, commercial_contract_id, site_id,
 *                     department_id, contract_type_id, attendance_type, job_title_id,
 *                     grade_id, nationality_id, tag_set, person_id, fingerprint_exempt
 *     FROM employment_contract JOIN person JOIN site JOIN commercial_contract …
 *     WHERE contract live ∩ period ≠ ∅ AND person.status ∉ (draft, archived)
 * ```
 *
 * The replacement is not plumbing. PRD §4.6: "the cohort must be the resolver's own
 * subject, not a convenient subset of it" — v1.0 enumerated site × department ×
 * attendance_type × period, the four attributes that were convenient, and never saw a
 * tag or a person-scope rule at all. Third meeting §5.3 records what that cost: a man
 * swept into "everyone" by the narrow vector could be excluded BY NAME from the one rule
 * that actually covered him, and the check would still certify the set complete. It
 * stopped being a review note and became «خطأً يدفع مالاً».
 *
 * So every decision below exists to keep the projection WIDE and the reduction HONEST:
 *
 *   **`person_id` and `fingerprint_exempt` are IN the vector.** Person-scope rules are
 *   the highest scope there is and therefore always win (PRD §4.2); the exempt cohort's
 *   pay behaviour is a `fingerprint_exempt_policy` rule that can only reach it through
 *   the flag (FR-EMP-11). A check blind to either validates a winner that is not the
 *   run-time winner.
 *
 *   **The reduction is by the FULL vector**, so زيد's شهري contract in التعبئة and his
 *   يوميات contract in الشافطة stay TWO cohorts (A3) while A8's rate-amendment twins —
 *   two rows over one post differing only in `pay_rate` and their dates, neither a
 *   targeting attribute — collapse into one.
 *
 *   **The window is the PERIOD, not the lifecycle word.** «live ∩ period ≠ ∅» over
 *   half-open `[from, to)`: عتويل's May pair carries `status = 'ended'` because it was
 *   closed at 2026-07-01 and it is the pair that pays him in May, while a contract
 *   closed AT the period start intersects nothing. A man hired on the 20th is paid for
 *   eleven days and every rule deciding that pay is checked for him now.
 *
 *   **`tag_set` comes from `tag_membership`, dated** (PD-33, PD-10): contract tags ∪
 *   person tags. There is deliberately no `employment_contract.tags[]` column — a second
 *   denormalised copy could only drift, and targeting silently disagreeing with the tag
 *   screen is a failure this project has already hit twice.
 *
 *   **An absent attribute is `undefined`, never `null`.** PD-22 makes an absent attribute
 *   SATISFY a negative condition, and the compiler tests that with `actual === undefined`
 *   — a `null` department would compare as the string `"null"` and quietly match nothing.
 *   So a NULL column is an omitted key here, which is exactly the shape
 *   `targeting-property.spec.ts` holds the two halves of the compiler to.
 */

/** `period` is "YYYY-MM"; the cohort's date is the period's first calendar day (spec §6). */
function periodStart(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period)
  if (!match) {
    throw new Error(
      `ContractCohortSource.enumerate(): period must be "YYYY-MM", got ${JSON.stringify(period)}`,
    )
  }
  return `${match[1]}-${match[2]}-01`
}

/**
 * Order-independent key over the WHOLE vector — the equivalence class (spec §2.6).
 * The same key SeedCohortSource uses, for the reason the interface exists: two sources
 * that reduced differently would make a phase-0 report and a phase-1 report two
 * different documents wearing one name.
 */
function cohortKey(subject: TargetingSubject): string {
  return JSON.stringify({ ...subject, tags: [...subject.tags].toSorted() })
}

type CohortDbRow = {
  legal_entity: string
  client: string | null
  commercial_contract: string | null
  site: string | null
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

/**
 * One row per (contract × period), already DISTINCT on the full vector.
 *
 * `legal_entity` is the entity's CODE and not its id: `db/seed/system-rule-set.ts`
 * targets `{legal_entity eq 'TAJWAL'}` at system scope, so a vector projecting the ULID
 * would match no rule at all and every cohort would report a gap on every one of the 24
 * kinds — a projection mistake that arrives as several thousand identical rows with
 * nothing pointing at its cause. Every OTHER organisational attribute is an id, because
 * that is what a rule written in the editor names.
 *
 * The commercial contract is the work package's when the contract bills against one
 * (FR-BIL-9: the shutdown ran nine packages against client PO numbers), and otherwise
 * the client's contract live in the period — picked with LIMIT 1 rather than joined, so
 * a client holding two live contract versions cannot silently double the cohort set.
 *
 * Every join is on an ID. INV-8: there is no name in this query and there is no name
 * join in it — سامي العموش is two men behind one `name_ar` string.
 */
const COHORTS_SQL = `
  WITH window_of AS (
    SELECT $1::date AS starts_on, ($1::date + INTERVAL '1 month')::date AS ends_on
  )
  SELECT DISTINCT
         le.code                                            AS legal_entity,
         s.client_id                                        AS client,
         COALESCE(wp.commercial_contract_id, (
           SELECT cc.id
             FROM commercial_contract cc
            WHERE cc.client_id = s.client_id
              AND cc.valid_from < w.ends_on
              AND (cc.valid_to IS NULL OR cc.valid_to > w.starts_on)
            ORDER BY cc.valid_from DESC, cc.id
            LIMIT 1
         ))                                                 AS commercial_contract,
         c.site_id                                          AS site,
         c.department_id                                    AS department,
         c.contract_type_id                                 AS contract_type,
         c.attendance_type                                  AS attendance_type,
         c.job_title_id                                     AS job_title,
         c.grade_id                                         AS grade,
         p.nationality_id                                   AS nationality,
         p.fingerprint_exempt                               AS fingerprint_exempt,
         p.id                                               AS person_id,
         tg.codes                                           AS tags
    FROM employment_contract c
    CROSS JOIN window_of w
    JOIN person p ON p.id = c.person_id
    JOIN site s ON s.id = c.site_id
    JOIN legal_entity le ON le.id = c.legal_entity_id
    LEFT JOIN work_package wp ON wp.id = c.work_package_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(array_agg(DISTINCT t.code ORDER BY t.code), ARRAY[]::text[]) AS codes
        FROM tag_membership tm
        JOIN tag t ON t.id = tm.tag_id
       WHERE ((tm.subject_kind = 'contract' AND tm.subject_ref = c.id)
              OR (tm.subject_kind = 'person' AND tm.subject_ref = p.id))
         AND tm.valid_from < w.ends_on
         AND (tm.valid_to IS NULL OR tm.valid_to > w.starts_on)
    ) tg ON true
   WHERE p.status NOT IN ('draft', 'archived')
     AND c.effective_from < w.ends_on
     AND (c.effective_to IS NULL OR c.effective_to > w.starts_on)
   ORDER BY person_id, site, department, job_title, grade, attendance_type
`

/** A NULL column is an ABSENT attribute (PD-22), so the key is omitted rather than nulled. */
function subjectOf(row: CohortDbRow, date: string): TargetingSubject {
  const subject: TargetingSubject = {
    legal_entity: row.legal_entity,
    fingerprint_exempt: row.fingerprint_exempt,
    person_id: row.person_id,
    // Canonical order in JS rather than in SQL: the collation a database happens to be
    // created with is not something the equivalence class may depend on.
    tags: [...(row.tags ?? [])].toSorted(),
    date,
  }
  if (row.client !== null) subject.client = row.client
  if (row.commercial_contract !== null) subject.commercial_contract = row.commercial_contract
  if (row.site !== null) subject.site = row.site
  if (row.department !== null) subject.department = row.department
  if (row.contract_type !== null) subject.contract_type = row.contract_type
  if (row.attendance_type !== null) subject.attendance_type = row.attendance_type
  if (row.job_title !== null) subject.job_title = row.job_title
  if (row.grade !== null) subject.grade = row.grade
  if (row.nationality !== null) subject.nationality = row.nationality
  return subject
}

export function createPgContractCohortSource(queryable: Queryable = appPool()): CohortSource {
  return {
    async enumerate(period: string): Promise<TargetingSubject[]> {
      const date = periodStart(period)
      const { rows } = await queryable.query<CohortDbRow>(COHORTS_SQL, [date])

      // SQL's DISTINCT already reduced by the vector as the database sees it; this second
      // pass reduces by the vector as the ENGINE sees it — tags canonically ordered, NULLs
      // gone. Two rows the database calls different because one carries a null the
      // projection drops are one cohort, and the check must see one.
      const seen = new Map<string, TargetingSubject>()
      for (const row of rows) {
        const subject = subjectOf(row, date)
        const key = cohortKey(subject)
        if (!seen.has(key)) seen.set(key, subject)
      }
      return [...seen.values()]
    },
  }
}
