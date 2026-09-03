import { ownerPool } from '../../setup.js'
import { seedLookupsFixture, seedOrgFixture } from '../p1/index.js'
import { corpusMonth, seedPatternFixture, seedShiftTypesFixture } from './index.js'

/**
 * The 456-person shutdown cohort (PRD §7.1, phase-2 gate §4).
 *
 * 456 is not a round number chosen for a benchmark — it is the row count of the
 * Shutdown mobilization sheet, four of which turned out to be spelling variants of
 * people already in it (case A6). The budget it carries is the one the customer will
 * feel: «المطلوب recomputation after a flip, 456-person cohort, one month, < 2 s», which
 * is the interactive path behind R-6's confirm.
 *
 * Everything here goes in as ONE statement per table over `unnest`. A loop of 456
 * inserts measures the loop.
 *
 * The pattern is the shutdown one: BR-20's declared twelve-hour standard day, 27 days
 * worked in the month and no rest day at all — «دورة تواريخ حرة» ran straight through.
 */

export const PERF_HEADCOUNT = 456
export const PERF_PERIOD = '2026-08'
export const PERF_FROM = '2026-08-01'

export type PerfCohort = {
  siteId: string
  departmentId: string
  rosterPatternId: string
  contractIds: string[]
  personIds: string[]
}

/** 12 h on the first 27 days of August 2026, nothing after — the shutdown's own shape. */
function shutdownDays(): ReturnType<typeof corpusMonth> {
  const cells = Array.from({ length: 31 }, (_, index) => (index < 27 ? 12 : null))
  return corpusMonth(PERF_PERIOD, cells)
}

export async function seedPerfCohort(): Promise<PerfCohort> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()
  const pattern = await seedPatternFixture({
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: 'SHD-12',
    nameAr: 'الشت داون — ١٢ ساعة',
    periodKind: 'monthly_slice',
    days: shutdownDays().map((day) => ({ ...day, shift_type_id: shifts.dailyId })),
  })

  const personIds = Array.from({ length: PERF_HEADCOUNT }, (_, i) => `PERFPRSN${String(i).padStart(17, '0')}`)
  const contractIds = Array.from({ length: PERF_HEADCOUNT }, (_, i) => `PERFEMPC${String(i).padStart(17, '0')}`)
  const assignmentIds = Array.from({ length: PERF_HEADCOUNT }, (_, i) => `PERFASGN${String(i).padStart(17, '0')}`)
  const jobNumbers = Array.from({ length: PERF_HEADCOUNT }, (_, i) => String(700_000 + i))

  // `job_title` is `seedLookupsFixture`'s to seed, not `seedOrgFixture`'s — this file
  // queried for one and threw a message blaming the wrong fixture, so `pnpm perf` failed in
  // `beforeAll` and took all three of the file's budgets with it, including the two
  // generator ones that have nothing to do with the cohort. Found by P2-T09's lane.
  const lookups = await seedLookupsFixture()
  const jobTitleId = lookups.jobTitleIds[0]

  await ownerPool().query(
    // `hire_date` is NOT NULL on `person`; omitting it made every row of this INSERT
     // fail. PERF_FROM is the cohort's own month, which is also when a shutdown crew is
     // mobilised — the shutdown IS the hire event for most of these 456.
    `INSERT INTO person (id, master_job_number, name_ar, status, hire_date, created_by)
     SELECT p.id, p.job_no, 'عامل شت داون ' || p.job_no, 'active', $3::date, 'perf'
       FROM unnest($1::text[], $2::text[]) AS p(id, job_no)
     ON CONFLICT (id) DO NOTHING`,
    [personIds, jobNumbers, PERF_FROM],
  )

  await ownerPool().query(
    `INSERT INTO employment_contract
       (id, person_id, site_id, department_id, job_title_id, attendance_type, effective_from,
        pay_rate_kind, pay_rate, created_by)
     SELECT c.id, c.person_id, $3, $4, $5, 'مقطوع', $6::date, 'daily', '14.0000', 'perf'
       FROM unnest($1::text[], $2::text[]) AS c(id, person_id)
     ON CONFLICT (id) DO NOTHING`,
    [contractIds, personIds, org.siteId, org.openDepartmentId, jobTitleId, PERF_FROM],
  )

  await ownerPool().query(
    `INSERT INTO pattern_assignment
       (id, person_id, employment_contract_id, department_id, roster_pattern_id,
        valid_from, valid_to, reason, created_by)
     SELECT a.id, a.person_id, a.contract_id, $4, $5, $6::date, NULL, 'حشد الشت داون', 'perf'
       FROM unnest($1::text[], $2::text[], $3::text[]) AS a(id, person_id, contract_id)
     ON CONFLICT (id) DO NOTHING`,
    [assignmentIds, personIds, contractIds, org.openDepartmentId, pattern.id, PERF_FROM],
  )

  return {
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    rosterPatternId: pattern.id,
    contractIds,
    personIds,
  }
}
