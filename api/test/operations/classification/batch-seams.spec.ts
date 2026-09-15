import { SCOPE_LEVELS, type CoverageSubject, type TargetingSubject } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { createResolver } from '../../../src/kernel/rules/index.js'
import { createOvertimeCoverageReader } from '../../../src/operations/attendance/index.js'
import {
  createClassificationRunner,
  createPersonDayClassificationService,
} from '../../../src/operations/classification/index.js'
import { createCachedLiveResolver } from '../../../src/operations/classification/live-resolver.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { activateSeededRuleSet, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import {
  seedFlipEventFixture,
  seedRosterCoverFixture,
  seedTransitionDayOverrideFixture,
} from '../../fixtures/p2/index.js'
import {
  seedAttendanceMonthFixture,
  seedAttendanceRuleLayer,
  seedOvertimeAuthorizationFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * P4-T13 — focused equivalence coverage for the batch/cache seams the performance work
 * introduced. The existing suite proves the runner end to end, the person-day layer, roster
 * semantics and idempotency; this file pins the NEW seams those do not reach:
 *
 *   1. the run-scoped cached live resolver must return byte-identical resolutions to the
 *      kernel resolver, per subject, across dates — the cache is on CANDIDATES only, so a
 *      department-B candidate must never be matched against a department-A subject;
 *   2. the set-oriented `person_day_classification` path must write the same row the
 *      single-day `classify` writes (and still supersede append-only, PD-347);
 *   3. the batched roster/rosterSource preload must keep `transition_day_override` first,
 *      with the un-overridden sibling day still resolving to its `pattern_day`.
 */

const HOUR = 3600
const PERIOD = '2026-05'

const CTX: WriteContext = {
  actorId: 'p4-t13',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p4-t13-batch-seams',
}

const REST_SYSTEM_RULE = 'RULE-P4-T13-REST-SYSTEM'
const REST_DEPARTMENT_RULE = 'RULE-P4-T13-REST-DEPT'

/** A gate date AFTER the fixture's 2026-05-14 — the fresh-read falsifier (Domain Constraint 14). */
const GATE_ON = '2026-08-01'

function subject(department: string, date: string): TargetingSubject {
  return {
    legal_entity: 'TAJWAL',
    department,
    attendance_type: 'شفتات',
    tags: [],
    date,
  }
}

/** A minimal active system set: one system rest rule + one department-scoped override. */
async function seedRestRuleWorld(): Promise<void> {
  await seedRuleTemplates()
  const { id } = await seedDraftRuleSet({
    id: 'SET-P4-T13-REST',
    name: 'P4-T13 batch seams',
    rules: [
      {
        id: REST_SYSTEM_RULE,
        kind: 'rest_day_multiplier',
        targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
        scopeLevel: SCOPE_LEVELS.system,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '1.2500' },
      },
      {
        id: REST_DEPARTMENT_RULE,
        kind: 'rest_day_multiplier',
        targeting: { all: [{ attr: 'department', op: 'eq', value: 'DEPT-B' }] },
        scopeLevel: SCOPE_LEVELS.department,
        templateId: templateId('rest_day_multiplier'),
        parameters: { enabled: true, multiplier: '2.0000' },
      },
    ],
  })
  await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })
}

async function seedPersonWithMonth(options: {
  attendanceType: 'شفتات' | 'شهري' | 'يوميات' | 'مقطوع'
  hours: number
  days: readonly number[]
}): Promise<{ personId: string; contractId: string; contract: { id: string } }> {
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
    attendanceType: options.attendanceType,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: options.hours })
  await seedAttendanceMonthFixture({
    contractIds: [contract.id],
    period: PERIOD,
    secondsPerDay: options.hours * HOUR,
    days: [...options.days],
    payable: true,
  })
  return { personId: person.id, contractId: contract.id, contract }
}

describe('P4-T13 batch/cache seams', () => {
  it('cached live resolver equals the kernel resolver per subject and date', async () => {
    await seedRestRuleWorld()
    const kernel = createResolver()
    const cached = createCachedLiveResolver()

    const deptA = subject('DEPT-A', '2026-05-14')
    const deptB = subject('DEPT-B', '2026-05-14')
    const deptALater = subject('DEPT-A', '2026-05-15')

    // Deliberately interleaved so a too-coarse `(entity, kind)` cache would leak the
    // department-B candidate into the department-A resolution.
    const resolutions = [
      [deptA, '2026-05-14'],
      [deptB, '2026-05-14'],
      [deptA, '2026-05-14'],
      [deptALater, '2026-05-15'],
      [deptB, '2026-05-15'],
    ] as const

    for (const [target, date] of resolutions) {
      const expected = await kernel.resolve('rest_day_multiplier', target, date)
      const actual = await cached.resolve('rest_day_multiplier', target, date)
      expect(actual).toEqual(expected)
    }

    // The subject distinction is real, not an artefact of equal system rules.
    expect((await cached.resolve('rest_day_multiplier', deptB, '2026-05-14')).rule.id).toBe(
      REST_DEPARTMENT_RULE,
    )
    expect((await cached.resolve('rest_day_multiplier', deptA, '2026-05-14')).rule.id).toBe(
      REST_SYSTEM_RULE,
    )
  })

  it('set-oriented person-day path writes the same row as single-day classify', async () => {
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    const world = await seedPersonWithMonth({ attendanceType: 'شهري', hours: 8, days: [14] })

    const { run_id } = await createClassificationRunner().run(
      { scope: 'person', ref: world.personId, period: PERIOD },
      CTX,
    )
    expect(run_id).toBeTruthy()

    const { rows: batchRows } = await ownerPool().query<{
      id: string
      total_actual_seconds: number
      statutory_basic_seconds: number
      statutory_overtime_seconds: number
      contract_count: number
      concurrency_check_kind: string
      over_16h: boolean
      over_24h: boolean
    }>(
      `SELECT id, total_actual_seconds, statutory_basic_seconds, statutory_overtime_seconds,
              contract_count, concurrency_check_kind, over_16h, over_24h
         FROM person_day_classification
        WHERE person_id = $1 AND entry_date = '2026-05-14'::date AND superseded_at IS NULL`,
      [world.personId],
    )
    expect(batchRows).toHaveLength(1)
    const batch = batchRows[0]!

    // The single-day path supersedes the batch row and writes the SAME values.
    await createPersonDayClassificationService().classify(
      { personId: world.personId, entryDate: '2026-05-14', statutoryDaySeconds: 8 * HOUR },
      CTX,
    )

    const { rows: currentRows } = await ownerPool().query<{
      id: string
      total_actual_seconds: number
      statutory_basic_seconds: number
      statutory_overtime_seconds: number
      contract_count: number
      concurrency_check_kind: string
      over_16h: boolean
      over_24h: boolean
    }>(
      `SELECT id, total_actual_seconds, statutory_basic_seconds, statutory_overtime_seconds,
              contract_count, concurrency_check_kind, over_16h, over_24h
         FROM person_day_classification
        WHERE person_id = $1 AND entry_date = '2026-05-14'::date AND superseded_at IS NULL`,
      [world.personId],
    )
    expect(currentRows).toHaveLength(1)
    const current = currentRows[0]!
    expect({ ...current, id: undefined }).toEqual({ ...batch, id: undefined })
    expect(current.id).not.toBe(batch.id)

    // PD-347: the batch row is retained as superseded evidence naming the replacement.
    const { rows: prior } = await ownerPool().query<{ superseded_by: string }>(
      `SELECT superseded_by FROM person_day_classification WHERE id = $1`,
      [batch.id],
    )
    expect(prior[0]?.superseded_by).toBe(current.id)
  })

  it('batched roster source keeps transition_day_override precedence, sibling keeps pattern_day', async () => {
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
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
      attendanceType: 'شهري',
    })
    const cover = await seedRosterCoverFixture({
      contractIds: [contract.id],
      period: PERIOD,
      hours: 8,
    })
    const flip = await seedFlipEventFixture({
      effectiveFrom: '2026-05-14',
      scopeRef: contract.id,
      newPatternId: cover.patternId,
    })
    const override = await seedTransitionDayOverrideFixture({
      employmentContractId: contract.id,
      date: '2026-05-14',
      seconds: 12 * HOUR,
      outgoingSeconds: 6 * HOUR,
      incomingSeconds: 6 * HOUR,
      incomingPatternId: cover.patternId,
      flipEventId: flip.id,
    })
    // 12 h on the override date, 12 h on the sibling: the roster cover is what differs.
    await seedAttendanceMonthFixture({
      contractIds: [contract.id],
      period: PERIOD,
      secondsPerDay: 12 * HOUR,
      days: [14, 15],
      payable: true,
    })

    await createClassificationRunner().run({ scope: 'person', ref: person.id, period: PERIOD }, CTX)

    const { rows } = await ownerPool().query<{
      entry_date: string
      roster_seconds: number
      trace_id: string
    }>(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date, roster_seconds, trace_id
         FROM day_classification
        WHERE employment_contract_id = $1 AND entry_date IN ('2026-05-14'::date, '2026-05-15'::date)
        ORDER BY entry_date`,
      [contract.id],
    )
    const overridden = rows.find((row) => row.entry_date === '2026-05-14')!
    const sibling = rows.find((row) => row.entry_date === '2026-05-15')!

    expect(overridden.roster_seconds, 'the base fallback would be the pattern 8 h').toBe(12 * HOUR)
    expect(sibling.roster_seconds, 'no override on 15 May: the pattern 8 h stands').toBe(8 * HOUR)

    const { rows: traces } = await ownerPool().query<{ id: string; steps: unknown[] }>(
      `SELECT id, steps FROM resolution_trace WHERE id = ANY($1::text[])`,
      [[overridden.trace_id, sibling.trace_id]],
    )
    const stepsById = new Map(traces.map((trace) => [trace.id, JSON.stringify(trace.steps)]))
    expect(stepsById.get(overridden.trace_id)).toContain(`transition_day_override#${override.id}`)
    expect(stepsById.get(sibling.trace_id)).toContain(`pattern_day#${cover.patternId}@2026-05-15`)
  })

  it('coverage reader memo has complete keys and never caches mutable consumption', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const org = await seedOrgFixture()
      await seedRuleTemplates()
      const { id } = await seedDraftRuleSet({
        id: 'SET-P4-T13-OT',
        name: 'P4-T13 coverage memo',
        rules: [
          {
            id: 'R-OT-SYS',
            kind: 'ot_authorization',
            targeting: { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] },
            scopeLevel: SCOPE_LEVELS.system,
            templateId: templateId('ot_authorization'),
            parameters: { enabled: true, mode: 'required' },
          },
          {
            id: 'R-OT-DEPT-B',
            kind: 'ot_authorization',
            targeting: { all: [{ attr: 'department', op: 'eq', value: org.closedDepartmentId }] },
            scopeLevel: SCOPE_LEVELS.department,
            templateId: templateId('ot_authorization'),
            parameters: { enabled: true, mode: 'not_required' },
          },
        ],
      })
      await activateSeededRuleSet(id, { effectiveFrom: '2026-01-01' })

      const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
      const personA = await seedPersonFixture({ n: 1 })
      const contractA = await seedContractFixture({
        n: 1,
        personId: personA.id,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        jobTitleId: lookups.jobTitleIds[0],
        gradeId: lookups.gradeIds[0],
      })
      const personB = await seedPersonFixture({ n: 2 })
      const contractB = await seedContractFixture({
        n: 2,
        personId: personB.id,
        siteId: org.siteId,
        departmentId: org.closedDepartmentId,
        jobTitleId: lookups.jobTitleIds[1] ?? lookups.jobTitleIds[0],
        gradeId: lookups.gradeIds[1] ?? lookups.gradeIds[0],
      })

      const date = '2026-05-14'
      const subjectA: CoverageSubject = {
        attendance_record_id: 'ar-a',
        person_id: personA.id,
        employment_contract_id: contractA.id,
        department_id: org.openDepartmentId,
        work_package_id: null,
        entry_date: date,
        overtime_eligible: true,
        overtime: { seconds: 2 * HOUR },
      }
      const subjectB: CoverageSubject = {
        ...subjectA,
        attendance_record_id: 'ar-b',
        person_id: personB.id,
        employment_contract_id: contractB.id,
        department_id: org.closedDepartmentId,
      }

      const reader = createOvertimeCoverageReader()
      // (1) Gate OFF (the outer wrapper): policy `required`, no cover yet.
      const a1 = await reader.cover(subjectA, date)
      const b1 = await reader.cover(subjectB, date)
      const a2 = await reader.cover(subjectA, date)
      const freshA = await createOvertimeCoverageReader().cover(subjectA, date)

      expect(a1.reason).toBe('no_authorisation')
      expect(b1.reason).toBe('department_not_required')
      // The department key is complete: the B call must not poison the cached A result.
      expect(a2).toEqual(freshA)

      // (2) THE FALSIFIER for Domain Constraint 14: the SAME reader instance must observe a
      // gate change on its next call. `date` is before `GATE_ON`, so a FRESH read resolves
      // `pre_gate_date`; a gate memoized on the first `cover()` would keep answering
      // `no_authorisation`. The helper restores NULL (the outer pre-image) on exit, success
      // or throw, before the rule/consumption assertions below continue.
      await withAttendanceSettings({ otAuthorizationGateFrom: GATE_ON }, async () => {
        const gated = await reader.cover(subjectA, date)
        expect(
          gated.reason,
          'the legal-entity gate is read fresh on every call, never memoized across a request (PD-148, Domain Constraint 14)',
        ).toBe('pre_gate_date')
      })

      // (3) Gate back OFF: the resolved-policy memo still has complete keys, and the mutable
      // authorisation consumption is read fresh.
      await seedOvertimeAuthorizationFixture({
        departmentId: org.openDepartmentId,
        fromDate: date,
        toDate: date,
        hoursCeiling: '10.0000',
        consumedSeconds: 0,
      })
      const covered1 = await reader.cover(subjectA, date)
      expect(covered1.authorization_id).toBeTruthy()
      expect(covered1.remaining?.seconds).toBe(10 * HOUR)

      await ownerPool().query(
        `UPDATE overtime_authorization SET consumed_seconds = $1 WHERE department_id = $2`,
        [4 * HOUR, org.openDepartmentId],
      )
      const covered2 = await reader.cover(subjectA, date)
      expect(covered2.remaining?.seconds, 'consumed_seconds is read fresh, never memoized').toBe(
        6 * HOUR,
      )
    })
  })
})
