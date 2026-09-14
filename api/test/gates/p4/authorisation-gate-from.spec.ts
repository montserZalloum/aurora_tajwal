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
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedOvertimeAuthorizationFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'

/**
 * `gate.md` §2, `gates/p4/authorisation-gate-from.spec.ts`:
 *
 *   > a record dated before `ot_authorization_gate_from` is fully authorised with
 *   > `policy_note = gate_off_before_effective_date`; the same record one day after the date
 *   > needs cover (PD-13).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createAuthorisationSplitService()` throws
 *   `owedBy('AuthorisationSplitService', 'P4-T06')`.
 * - **Reaches the writer.** T06's split; the coverage reader is the REAL
 *   `createOvertimeCoverageReader()` (phase 3's landed reader) over seeded
 *   `overtime_authorization` rows and the actual `legal_entity.ot_authorization_gate_from`
 *   setting — no permissive injected reader.
 * - **Golden not from the SUT.** `authorisation-cases.json`'s `gate_from = 2026-06-01`,
 *   `before_gate.record.entry_date = 2026-05-31`, `after_gate_needs_cover … = 2026-06-02`,
 *   and PD-13; the reader's own `pre_gate_date` reason is asserted as a green control.
 * - **Negative control is reachable.** The pre-gate case must be FULLY authorised while the
 *   same subject one day later is NOT, so a splitter that ignored the date fails one of them.
 * - **Pins sourced.** PD-13 (`0303`'s gate judged on `entry_date`), spec §2.4, `OT_COVERAGE_*`.
 * - **Tenancy probe: N/A.** No route; the split is called by the runner/API.
 */

const HOUR = 3600
const GATE_FROM = '2026-06-01'
const BEFORE = '2026-05-31'
const AFTER = '2026-06-02'

type World = {
  beforeSubject: CoverageSubject
  afterSubject: CoverageSubject
  uncoveredSubject: CoverageSubject
}

async function seedGateWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8 })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-06', hours: 8 })
  // A REAL `ot_authorization` rule layer. `seedAttendanceRuleLayer()` does NOT seed this kind
  // (the seed's flavorOverride has no branch for it), so the post-gate subject would otherwise
  // halt with NoRuleResolves before the split is even reached.
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    id: 'RS-P4-GATEFROM',
    name: 'p4 gate-from',
    rules: [
      {
        id: 'RULE-P4-GATEFROM-REQUIRED',
        kind: 'ot_authorization',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('ot_authorization'),
        parameters: { enabled: true, mode: 'required' },
      },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })

  const subjectFor = async (entryDate: string, overtimeHours: number): Promise<CoverageSubject> => {
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate,
      payableSeconds: overtimeHours * HOUR,
    })
    return {
      attendance_record_id: record.id,
      person_id: person.id,
      employment_contract_id: contract.id,
      department_id: org.openDepartmentId,
      work_package_id: null,
      entry_date: entryDate,
      overtime_eligible: true,
      overtime: { seconds: overtimeHours * HOUR },
    }
  }

  const beforeSubject = await subjectFor(BEFORE, 4)
  const afterSubject = await subjectFor(AFTER, 4)
  // Post-gate but OUTSIDE the June cover's range: the required policy resolves with no
  // matching authorisation, so this subject is genuinely uncovered.
  const uncoveredSubject = await subjectFor('2026-08-15', 4)
  await seedOvertimeAuthorizationFixture({
    departmentId: org.openDepartmentId,
    fromDate: '2026-06-01',
    toDate: '2026-06-30',
    hoursCeiling: '10.0000',
  })

  return { beforeSubject, afterSubject, uncoveredSubject }
}

describe('authorisation-gate-from · the effective date governs the split (PD-13)', () => {
  it('the real coverage reader resolves pre_gate_date before the gate (green control)', async () => {
    const world = await seedGateWorld()
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const resolution = await createOvertimeCoverageReader().resolvePolicy(world.beforeSubject)
      expect(resolution.reason).toBe('pre_gate_date')
      expect(resolution.rule_id).toBeNull()
    })
  })

  it('a record dated the day BEFORE the gate is fully authorised with the gate-off note', async () => {
    const world = await seedGateWorld()
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const reader = createOvertimeCoverageReader()

      // RED HERE: the factory throws `owedBy('AuthorisationSplitService', 'P4-T06')`.
      const split = await createAuthorisationSplitService().split(world.beforeSubject, BEFORE, reader)
      expect(split.authorisedSeconds).toBe(4 * HOUR)
      expect(split.unauthorisedSeconds).toBe(0)
      expect(split.policyNote).toBe('gate_off_before_effective_date')
    })
  })

  it('a post-gate record inside the cover is authorised against that cover', async () => {
    const world = await seedGateWorld()
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const reader = createOvertimeCoverageReader()
      // The real reader resolves the required policy for this post-gate subject.
      const resolution = await createOvertimeCoverageReader().resolvePolicy(world.afterSubject)
      expect(resolution.policy).toBe('required')
      expect(resolution.rule_id).not.toBeNull()

      const split = await createAuthorisationSplitService().split(world.afterSubject, AFTER, reader)
      expect(split.authorisedSeconds).toBe(4 * HOUR)
      expect(split.unauthorisedSeconds).toBe(0)
      expect(split.authorisationId, 'a live June authorisation covered these hours').not.toBeNull()
    })
  })

  it('a post-gate record OUTSIDE cover is wholly unauthorised with no_authorisation', async () => {
    const world = await seedGateWorld()
    await withAttendanceSettings({ otAuthorizationGateFrom: GATE_FROM }, async () => {
      const reader = createOvertimeCoverageReader()
      // A distinct, uncovered subject: required policy, no matching authorisation.
      const split = await createAuthorisationSplitService().split(
        world.uncoveredSubject,
        world.uncoveredSubject.entry_date,
        reader,
      )
      expect(split.authorisedSeconds).toBe(0)
      expect(split.unauthorisedSeconds).toBe(4 * HOUR)
      expect(split.policyNote).toBe('no_authorisation')
      expect(split.authorisationId).toBeNull()
    })
  })
})
