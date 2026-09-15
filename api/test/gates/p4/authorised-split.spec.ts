import { SCOPE_LEVELS, type CoverageSubject } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createOvertimeCoverageReader } from '../../../src/operations/attendance/index.js'
import { createAuthorisationSplitService } from '../../../src/operations/classification/index.js'
import { activateSeededRuleSet, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedDepartmentFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedOvertimeAuthorizationFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'

/**
 * `gate.md` §2, `gates/p4/authorised-split.spec.ts`:
 *
 *   > no cover ⇒ authorised 0 / unauthorised = overtime and an `unauthorised_overtime` item;
 *   > a department cover with a 10 h ceiling over three days of 4 h overtime ⇒ 4 / 4 / 2
 *   > authorised in entry-date order and the third day queued; … `not_required` on a
 *   > department (the toggle) ⇒ all authorised and the choice listed in the run summary; the
 *   > two halves always sum to overtime.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createAuthorisationSplitService()` throws
 *   `owedBy('AuthorisationSplitService', 'P4-T06')`.
 * - **Reaches the writer.** T06's split, exercised against the REAL
 *   `createOvertimeCoverageReader()` and real `overtime_authorization` rows/rule layer.
 *   `tasks.md` assigns the per-run ceiling consumption in entry-date order to T06, so the
 *   4/4/2 case uses ONE `AuthorisationSplitService` instance and the real reader; the test does
 *   NOT fake `remaining`/`consumed`.
 * - **Golden not from the SUT.** `authorisation-cases.json`'s `expected` cells and the real
 *   reader's ceiling arithmetic; `authorised + unauthorised = overtime`.
 * - **Negative control is reachable.** `no_cover`, `not_required` and the ceiling sequence pull
 *   the split in different directions.
 * - **OWNERSHIP BOUNDARY.** The `unauthorised_overtime` QUEUE ITEM and the `not_required` entry
 *   in the run SUMMARY remain P4-T09/T10's integration surface; this file pins the T06 boundary.
 * - **Pins sourced.** spec §2.4 (FR-ATT-6 / PRD-INV-21), `authorisation-cases.json`, tasks.md T06.
 * - **Tenancy probe: N/A.** No route.
 */

const HOUR = 3600
const PERIOD = '2026-07'

type World = {
  ceilingSubjects: CoverageSubject[]
  noCoverSubject: CoverageSubject
  notRequiredSubject: CoverageSubject
}

async function seedSplitWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const departmentA = (
    await seedDepartmentFixture({ n: 1, siteId: org.siteId, code: 'P4-DEPT-A', nameAr: 'قسم أ' })
  ).id
  const departmentB = (
    await seedDepartmentFixture({ n: 2, siteId: org.siteId, code: 'P4-DEPT-B', nameAr: 'قسم ب' })
  ).id
  const departmentC = (
    await seedDepartmentFixture({ n: 3, siteId: org.siteId, code: 'P4-DEPT-C', nameAr: 'قسم ج' })
  ).id

  const personA = await seedPersonFixture({ n: 1 })
  const personB = await seedPersonFixture({ n: 2 })
  const personC = await seedPersonFixture({ n: 3 })
  const contractA = (
    await seedContractFixture({ n: 1, personId: personA.id, siteId: org.siteId, departmentId: departmentA, jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[0] })
  ).id
  const contractB = (
    await seedContractFixture({ n: 2, personId: personB.id, siteId: org.siteId, departmentId: departmentB, jobTitleId: lookups.jobTitleIds[1], gradeId: lookups.gradeIds[1] })
  ).id
  const contractC = (
    await seedContractFixture({ n: 3, personId: personC.id, siteId: org.siteId, departmentId: departmentC, jobTitleId: lookups.jobTitleIds[0], gradeId: lookups.gradeIds[2] })
  ).id
  await seedRosterCoverFixture({ contractIds: [contractA, contractB, contractC], period: PERIOD, hours: 8 })

  // The real ot_authorization rule layer: system `required`; department B `not_required`.
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    id: 'RS-P4-AUTHSPLIT',
    name: 'p4 authorised split',
    rules: [
      { id: 'RULE-P4-AUTHSPLIT-REQUIRED', kind: 'ot_authorization', targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] }, scopeLevel: SCOPE_LEVELS.system, templateId: templateId('ot_authorization'), parameters: { enabled: true, mode: 'required' } },
      { id: 'RULE-P4-AUTHSPLIT-NOTREQ', kind: 'ot_authorization', targeting: { all: [{ attr: 'department', op: 'eq', value: departmentB }] }, scopeLevel: SCOPE_LEVELS.department, templateId: templateId('ot_authorization'), parameters: { enabled: true, mode: 'not_required' } },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })

  // Department A: the authored 10 h ceiling, nothing consumed. Department C: none.
  await seedOvertimeAuthorizationFixture({
    departmentId: departmentA,
    fromDate: '2026-07-01',
    toDate: '2026-07-31',
    hoursCeiling: '10.0000',
    consumedSeconds: 0,
  })

  const subjectFor = async (
    entryDate: string,
    overtimeHours: number,
    contractId: string,
    personId: string,
    departmentId: string,
  ): Promise<CoverageSubject> => {
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contractId,
      departmentId,
      entryDate,
      payableSeconds: overtimeHours * HOUR,
    })
    return {
      attendance_record_id: record.id,
      person_id: personId,
      employment_contract_id: contractId,
      department_id: departmentId,
      work_package_id: null,
      entry_date: entryDate,
      overtime_eligible: true,
      overtime: { seconds: overtimeHours * HOUR },
    }
  }

  return {
    ceilingSubjects: [
      await subjectFor('2026-07-10', 4, contractA, personA.id, departmentA),
      await subjectFor('2026-07-11', 4, contractA, personA.id, departmentA),
      await subjectFor('2026-07-12', 4, contractA, personA.id, departmentA),
    ],
    noCoverSubject: await subjectFor('2026-07-08', 4, contractC, personC.id, departmentC),
    notRequiredSubject: await subjectFor('2026-07-07', 4, contractB, personB.id, departmentB),
  }
}

describe('authorised-split · the FR-ATT-6 split against the real phase-3 cover', () => {
  it('a 4 h overtime with no matching cover is wholly unauthorised, note names the reason', async () => {
    // PD-148: `legal_entity.ot_authorization_gate_from` survives truncation and is left at
    // the seeded `2026-08-01` by a prior p3 file in the same process. Pin it OFF for the
    // whole case; the helper restores the pre-image on success AND on throw.
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const world = await seedSplitWorld()
      const reader = createOvertimeCoverageReader()

      const split = await createAuthorisationSplitService().split(
        world.noCoverSubject,
        world.noCoverSubject.entry_date,
        reader,
      )
      expect(split.authorisedSeconds).toBe(0)
      expect(split.unauthorisedSeconds).toBe(4 * HOUR)
      expect(split.policyNote).toBe('no_authorisation')
      expect(split.authorisedSeconds + split.unauthorisedSeconds).toBe(
        world.noCoverSubject.overtime.seconds,
      )
    })
  })

  it('a 10 h ceiling over three 4 h days consumes 4 / 4 / 2 in entry-date order', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const world = await seedSplitWorld()
      const reader = createOvertimeCoverageReader()
      // ONE service instance: it owns the per-run ceiling consumption (tasks.md T06).
      const service = createAuthorisationSplitService()

      const authorised: number[] = []
      const unauthorised: number[] = []
      for (const subject of world.ceilingSubjects.toSorted((a, b) =>
        a.entry_date.localeCompare(b.entry_date),
      )) {
        const split = await service.split(subject, subject.entry_date, reader)
        authorised.push(split.authorisedSeconds)
        unauthorised.push(split.unauthorisedSeconds)
        // Continuity on every day: the halves sum to the overtime.
        expect(split.authorisedSeconds + split.unauthorisedSeconds).toBe(subject.overtime.seconds)
      }

      expect(authorised).toEqual([4 * HOUR, 4 * HOUR, 2 * HOUR])
      expect(unauthorised).toEqual([0, 0, 2 * HOUR])
    })
  })

  it('a department not_required policy authorises all overtime and reports the reason', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const world = await seedSplitWorld()
      const reader = createOvertimeCoverageReader()
      const split = await createAuthorisationSplitService().split(
        world.notRequiredSubject,
        world.notRequiredSubject.entry_date,
        reader,
      )
      expect(split.authorisedSeconds).toBe(4 * HOUR)
      expect(split.unauthorisedSeconds).toBe(0)
      expect(split.policy).toBe('not_required')
      expect(split.policyNote).toBe('department_not_required')
    })
  })
})
