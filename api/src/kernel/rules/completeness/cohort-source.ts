import { createHash } from 'node:crypto'
import { EMPLOYEES, TAGS } from '@tajwal/seed-data'
import type { TargetingSubject } from '@tajwal/contracts'
import type { CohortSource } from '../index.js'

/** Migration 0003 / spec §1.1: exactly one legal entity, code TAJWAL, in P0. */
const LEGAL_ENTITY = 'TAJWAL'

// Keep in step with api/db/seed/ids.ts without making the runtime rules package
// depend on the database seeder. TAGS are keyed by their stable seed-local key.
function seedTagId(key: string): string {
  return createHash('sha256').update(`tajwal-seed:tag:${key}`).digest('hex').slice(0, 26)
}

const TAG_IDS_BY_NAME = new Map(
  TAGS.map((tag, index) => [tag.name, seedTagId(`TAG-${String(index + 1).padStart(2, '0')}`)]),
)

/** `period` is "YYYY-MM"; the cohort's date is the period's first calendar day (spec §6). */
function periodStart(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period)
  if (!match) {
    throw new Error(
      `SeedCohortSource.enumerate(): period must be "YYYY-MM", got ${JSON.stringify(period)}`,
    )
  }
  return `${match[1]}-${match[2]}-01`
}

/** Order-independent key: the same tag SET in a different order is the SAME cohort. */
function cohortKey(subject: TargetingSubject): string {
  return JSON.stringify({ ...subject, tags: subject.tags.toSorted() })
}

/**
 * Cohorts from `packages/seed-data` `EMPLOYEES` (spec §6, the deviation table §8's
 * `CohortSource` note): site, department, attendance type, job title, grade,
 * nationality, tags, person id, date = period start — projected on EVERY targetable
 * attribute the seed population actually carries, tags and person_id included.
 *
 * That inclusion is the entire reason this task exists (third meeting §5.3). The
 * previous vendor's check enumerated (site × department × attendance type × period)
 * — the four attributes that were convenient — and never saw a tag or a person-scope
 * rule at all. A person swept into "everyone" by that narrower vector could be
 * excluded by name from the ONE rule that actually covers them, and the old check
 * would still report the set complete: it certified a winner that was not the
 * winner. Every field below exists so that cannot happen again.
 *
 * Reduced to equivalence classes: two employees whose FULL vector is identical
 * (same tag set, any order) collapse to one cohort (spec §2.4). Because `person_id`
 * is part of that vector and unique per employee, the reduction is a structural
 * no-op over this specific 240-employee population — it still runs the same way a
 * population where it would matter (contract-backed, phase 1) would need it to.
 */
export function createSeedCohortSource(): CohortSource {
  const names = new Map(EMPLOYEES.map((employee) => [employee.jobNo, employee.name]))
  return {
    personNameOf: (personId) => names.get(personId) ?? null,
    async enumerate(period: string): Promise<TargetingSubject[]> {
      const date = periodStart(period)
      const seen = new Map<string, TargetingSubject>()

      for (const employee of EMPLOYEES) {
        const subject: TargetingSubject = {
          legal_entity: LEGAL_ENTITY,
          site: employee.siteId,
          department: employee.department,
          attendance_type: employee.attendanceType,
          job_title: employee.jobCode,
          grade: employee.grade,
          nationality: employee.nationality,
          tags: employee.tags.map((name) => TAG_IDS_BY_NAME.get(name) ?? name).toSorted(),
          person_id: employee.jobNo,
          date,
        }
        const key = cohortKey(subject)
        if (!seen.has(key)) seen.set(key, subject)
      }

      return [...seen.values()]
    },
  }
}
