import type { SsAllocationResolver, SsAssessmentService, SsWageBoundService } from './index.js'
import { createSsAssessmentService as createAssessment } from './ss/assessment.service.js'
import { createSsAllocationResolver as createAllocation } from './ss/allocation.js'
import { createSsWageBoundService as createWageBounds } from './ss/wage-bounds.service.js'

/**
 * P5-T10 — social security: assessment, allocation, reservation,
 * `person_month_deduction`, pot validation (spec §1.6, §2.9; BR-9a…BR-9e; tasks.md T10).
 *
 * `aggregated_days` is `COUNT(DISTINCT entry_date)` across every site, statement and cycle
 * in the calendar month BEFORE any threshold; one subscription per person per month
 * (`ss_assessment_person_month`); a visible reservation when the primary period has not run.
 *
 * Routes `PayrollSsTaxModule` registers: `GET /ss-assessments?period=&site=&warning=`,
 * `POST /ss-assessments/{person}/{month}/override`,
 * `…/acknowledge-warning`, `GET /ss-wage-bounds`, `PUT /ss-wage-bounds`.
 */

export function createSsAssessmentService(): SsAssessmentService {
  return createAssessment()
}

export function createSsAllocationResolver(): SsAllocationResolver {
  return createAllocation()
}

export function createSsWageBoundService(): SsWageBoundService {
  return createWageBounds()
}
