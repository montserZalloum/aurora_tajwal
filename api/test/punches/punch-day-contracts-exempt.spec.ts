import type { PunchListResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { allowedPermissions } from '../authz/matrix.js'
import { seedOrgFixture, seedPersonFixture, seedContractFixture, seedLookupsFixture } from '../fixtures/p1/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture } from '../fixtures/p3/index.js'
import { seedPayrollRuleLayer } from '../fixtures/p5/index.js'
import { ammanInstant } from '../fixtures/corpus/index.js'
import { dayOf, INOUT_BADGE, seedInoutWorld } from '../fixtures/inout/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../support/app.js'
import { ownerPool } from '../setup.js'

/**
 * `PunchListResponse.contracts_exempt` — the ADDITIVE field T-6 reads so that an exempt man's
 * day can SAY why it has punches and no attendance (PD-673 R9 / study §12.0, §12.1 and §14;
 * OD-6: «معفى من البصمة» is the answer of the ONE dated, per-contract predicate).
 *
 * ## Why this rides the punches read and not `GET /contracts/exempt-conflicts`
 *
 * The exempt-conflicts route (`kernel/identity/contract.controller.ts:125-133`) answers
 * §12.0b's HR REMEDIATION question — «every contract whose person is flagged exempt while the
 * dated predicate FAILS», a site-wide list of broken configuration. T-6 asks a different
 * question, about one person on one day, and the screen would have to filter that list down
 * to a person and re-derive «and what if the policy resolved to something else that day».
 * So the day read carries the verdict per contract directly.
 *
 * The permission is therefore the route's OWN, unchanged: `attendance.punch.manage`
 * (`punches.controller.ts:72-79`). The matrix says a site supervisor holds it
 * (`test/authz/matrix.ts`, `attendance.punch.manage: site_supervisor: A`) and does NOT hold
 * `identity.contract.create`/`amend`/`close`, which are the codes an HR remediation report
 * would travel on. Case 4 below proves the field arrives for a session holding ONLY
 * `attendance.punch.manage`, so no second capability is introduced by reading it.
 *
 * ## What is under test
 *
 * ONE thing: that the read answers from `isFixedPayExempt`'s clause order (§12.0) — all THREE
 * clauses, per contract, ON THE REQUESTED DATE — and never from the undated
 * `person.fingerprint_exempt` flag, which §12.0 says 16 dev people carry while their
 * resolved policy still pays from classified attendance.
 *
 *   1. flagged + `pay_rate_kind = 'monthly'` + `policy = 'fixed_salary_no_premiums'` → `true`
 *   2. flagged + a `يوميات` contract → `false` (OD-6's CONFIGURATION CONFLICT: attendance-based
 *      until the data is corrected, and this read must not dress it as exempt)
 *   3. not flagged → `false` (the ordinary day, and the case a person-level flag would miss)
 *   4. a supervisor's own permission set reaches it (no HR code involved)
 *
 * ## Placement
 *
 * `api/test/punches/` — deliberately NOT `api/test/gates/inout/`, which another lane owns.
 * The sibling predicates (`gates/inout/grid-contract-exempt.spec.ts`) prove the same function
 * one grid CELL at a time; this file proves the PUNCHES read that T-6 actually calls.
 */

/** §12.0's third clause: the dated policy that makes a flagged monthly contract exempt. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

const PERIOD = '2026-05'
const DAY = dayOf(PERIOD, 12)
const SERIAL = 'WSE5-T6-EXEMPT-DEV-01'

let app: TestApp

/** The day under test, as a URL — `listPunchesQuerySchema`'s two required params (punch.ts). */
function urlFor(personId: string, date = DAY): string {
  return `/api/punches?person=${encodeURIComponent(personId)}&date=${date}&include_cleaned=true`
}

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app.close()
})

describe('PunchListResponse.contracts_exempt — the T-6 read of the exempt predicate (PD-673 R9, study §12.0/§14)', () => {
  /** ONE rule layer for every case, so the variable under test is the CONFIGURATION and not
   *  whichever policy a fixture happened to seed. */
  async function seedRuleLayer() {
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES, taxBrackets: false, ssBounds: false })
  }

  /** Two punches on the day: the inspector's question is «punches, no attendance». */
  async function seedDayPunches(personId: string): Promise<void> {
    const batch = await seedImportBatchFixture({ sourceKind: 'biotime_export' })
    const seeded = await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: SERIAL,
        rawBadge: INOUT_BADGE,
        punchedAt: ammanInstant(DAY, '08:00'),
        punchState: 'check_in',
        personId,
        resolutionStatus: 'resolved',
        resolutionReason: 'matched_identifier',
        entryDateProvisional: DAY,
        cleaningState: 'kept',
      },
      {
        deviceSerial: SERIAL,
        rawBadge: INOUT_BADGE,
        punchedAt: ammanInstant(DAY, '16:00'),
        punchState: 'check_out',
        personId,
        resolutionStatus: 'resolved',
        resolutionReason: 'matched_identifier',
        entryDateProvisional: DAY,
        cleaningState: 'kept',
      },
    ])
    expect(seeded.inserted, 'the fixture must write the two punches the read reports').toBe(2)
  }

  it('carries exempt: true for a flagged MONTHLY contract under the fixed-salary policy', async () => {
    await seedRuleLayer()
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 21,
    })
    await seedDayPunches(world.personId)

    const { agent } = await app.asStaff()
    const response = await agent.get(urlFor(world.personId))
    expect(response.status, response.text).toBe(200)
    const body = response.body as PunchListResponse

    expect(body.contracts_exempt, JSON.stringify(body.contracts_exempt)).toEqual([
      { contract_id: world.contractId, exempt: true },
    ])
    // R9: the punches are KEPT and SHOWN (§12.1 «punches and any pairs they form are kept as
    // evidence»). The flag is an addition to the day, never a filter over it — a read that
    // emptied `rows` for an exempt person would make the evidence disappear.
    expect(body.rows).toHaveLength(2)
  })

  it('carries exempt: false for an ATTENDANCE-based contract of a flagged person (OD-6 §12.0b)', async () => {
    await seedRuleLayer()
    // Same fixed-salary policy, so the ONLY variable is clause 2: the pay rate kind. §12.0 is
    // explicit that this combination is a CONFIGURATION CONFLICT and not a business case —
    // «their pay IS attendance-based, so the fixed-salary path must never run for them».
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      n: 22,
    })
    await seedDayPunches(world.personId)

    const { agent } = await app.asStaff()
    const response = await agent.get(urlFor(world.personId))
    expect(response.status, response.text).toBe(200)
    const body = response.body as PunchListResponse

    expect(body.contracts_exempt).toEqual([{ contract_id: world.contractId, exempt: false }])
  })

  it('carries exempt: false for a person who is NOT flagged — the flag is not the answer', async () => {
    await seedRuleLayer()
    // Clause 1 alone fails. §12.0 reports 16 dev people carrying the flag while their resolved
    // policy still pays from attendance; a read that answered from the flag would tell a
    // supervisor that an ordinary attendance-based day is exempt.
    const world = await seedInoutWorld({ period: PERIOD, attendanceType: 'يوميات', payRateKind: 'daily', n: 23 })
    await seedDayPunches(world.personId)

    const { agent } = await app.asStaff()
    const response = await agent.get(urlFor(world.personId))
    expect(response.status, response.text).toBe(200)
    const body = response.body as PunchListResponse

    expect(body.contracts_exempt).toEqual([{ contract_id: world.contractId, exempt: false }])
  })

  it('answers a SITE SUPERVISOR on the punches permission alone — no HR code involved', async () => {
    await seedRuleLayer()
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 24,
    })
    await seedDayPunches(world.personId)

    // Read the role's REAL permission set out of the matrix rather than naming codes by hand,
    // so this cannot quietly become a second copy of the matrix that drifts from it.
    const supervisorCodes = allowedPermissions('site_supervisor')
    expect(
      supervisorCodes,
      'the screen T-6 builds the exempt note into is the punch inspector, so a site supervisor ' +
        'must be able to open the day at all',
    ).toContain('attendance.punch.manage')

    const supervisor = await app.asStaffWith(supervisorCodes)
    const response = await supervisor.agent.get(urlFor(world.personId))
    expect(response.status, response.text).toBe(200)
    expect((response.body as PunchListResponse).contracts_exempt).toEqual([
      { contract_id: world.contractId, exempt: true },
    ])

    // And the narrower claim: the field is NOT behind `identity.contract.read`, so a caller
    // who may inspect punches but holds no contracts permission still receives it.
    const punchOnly = await app.asStaffWith(['attendance.punch.manage'])
    const narrow = await punchOnly.agent.get(urlFor(world.personId))
    expect(narrow.status, narrow.text).toBe(200)
    expect(
      (narrow.body as PunchListResponse).contracts_exempt,
      'reading the exempt verdict must not require a capability the inspector did not have',
    ).toEqual([{ contract_id: world.contractId, exempt: true }])
  })

  it('reports EVERY contract LIVE on the date, one row each — a person may hold a fixed-pay and an attendance-based contract at once', async () => {
    await seedRuleLayer()
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 25,
    })
    // A SECOND contract for the same person, attendance-based. OD-6: «is this man exempt?» has
    // no single answer, which is why the field is per CONTRACT — a person-level boolean would
    // have to pick one and hide the other.
    //
    // The job title MUST differ: `employment_contract_no_same_post_overlap` (0103:178-184)
    // refuses two overlapping contracts for one person at one place in one department in one
    // post — and §12.0's own example is a monthly and a `يوميات` engagement, i.e. two posts.
    const lookups = await seedLookupsFixture()
    const daily = await seedContractFixture({
      id: 'EMPC-WSE5-EXEMPT-DAILY',
      personId: world.personId,
      siteId: world.siteId,
      departmentId: world.departmentId,
      jobTitleId: lookups.jobTitleIds[1],
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
    })
    await seedDayPunches(world.personId)

    const { agent } = await app.asStaff()
    const response = await agent.get(urlFor(world.personId))
    expect(response.status, response.text).toBe(200)
    const rows = (response.body as PunchListResponse).contracts_exempt

    expect(rows).toHaveLength(2)
    expect(
      rows.find((row) => row.contract_id === world.contractId),
      'the fixed-pay contract of a flagged person under the fixed-salary policy',
    ).toEqual({ contract_id: world.contractId, exempt: true })
    expect(
      rows.find((row) => row.contract_id === daily.id),
      '§12.0b — a flagged person on an attendance-based contract is NOT exempt, even beside an exempt one',
    ).toEqual({ contract_id: daily.id, exempt: false })
  })

  it('is DATED — the same contract answers true on its last live day and drops off the day after it closes', async () => {
    await seedRuleLayer()
    // The `effective_to` half-open window is what dates the exemption; a read that ignored it
    // would keep saying «معفى من البصمة» for a contract that has ended.
    //
    // `effective_to` is the FIRST day the contract is NOT live — `0103:183`'s `daterange(from,
    // to, '[)')` — so the closing day must be the day AFTER the one under test.
    const org = await seedOrgFixture({ n: 26 })
    const person = await seedPersonFixture({ n: 26, nameAr: 'مُعفى ينتهي عقده', fingerprintExempt: true })
    const contract = await seedContractFixture({
      id: 'EMPC-WSE5-EXEMPT-CLOSING',
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      effectiveFrom: '2026-01-01',
      effectiveTo: dayOf(PERIOD, 13),
    })

    const { agent } = await app.asStaff()
    const onTheLastDay = await agent.get(urlFor(person.id, DAY))
    expect(onTheLastDay.status, onTheLastDay.text).toBe(200)
    expect((onTheLastDay.body as PunchListResponse).contracts_exempt).toEqual([
      { contract_id: contract.id, exempt: true },
    ])

    const theDayAfter = await agent.get(urlFor(person.id, dayOf(PERIOD, 13)))
    expect(theDayAfter.status, theDayAfter.text).toBe(200)
    expect(
      (theDayAfter.body as PunchListResponse).contracts_exempt,
      '[effective_from, effective_to) — `effective_to` is the FIRST day the contract is not live, ' +
        'so the day it names must not answer as exempt',
    ).toEqual([])
  })

  it('is EMPTY for an unknown person — the same empty answer the punches carry (PD-319)', async () => {
    await seedRuleLayer()
    const { agent } = await app.asStaff()
    const response = await agent.get(urlFor('PRSN-WSE5-NOBODY'))
    expect(response.status, response.text).toBe(200)
    const body = response.body as PunchListResponse
    expect(body.rows).toEqual([])
    expect(body.contracts_exempt, 'a filter on a list, never a 404 and never a foreign row').toEqual([])
  })

  it('never names a contract in ANOTHER legal entity — the read is scoped like its punches', async () => {
    await seedRuleLayer()
    let second: SecondLegalEntity | null = null
    try {
      second = await seedSecondLegalEntity()
      const world = await seedInoutWorld({
        period: PERIOD,
        fingerprintExempt: true,
        attendanceType: 'شهري',
        payRateKind: 'monthly',
        n: 27,
      })
      // One person, ONE contract, and a CLONE of it in the SECOND entity. A person may hold
      // contracts across entities, so naming this id from an entity-1 session would be a tenancy
      // leak from a route whose punches are already entity-scoped (ORCHESTRATION §2.5 A).
      //
      // The clone takes a different job title because `employment_contract_no_same_post_overlap`
      // (0103:178-184) keys on person/site/department/title and does NOT include the entity — a
      // same-post clone would be refused by the database before tenancy was ever reached.
      const lookups = await seedLookupsFixture()
      const cloneId = 'EMPC-WSE5-EXEMPT-ENTITY2'
      await ownerPool().query(
        `INSERT INTO employment_contract
           (id, legal_entity_id, person_id, site_id, department_id, work_package_id, job_title_id,
            grade_id, contract_type_id, attendance_type, effective_from, effective_to,
            pay_rate_kind, pay_rate, overtime_eligible, is_primary, status)
         SELECT $1, $2, person_id, site_id, department_id, work_package_id, $3,
                grade_id, contract_type_id, attendance_type, effective_from, effective_to,
                pay_rate_kind, pay_rate, overtime_eligible, false, status
           FROM employment_contract WHERE id = $4`,
        [cloneId, second.id, lookups.jobTitleIds[1], world.contractId],
      )
      await seedDayPunches(world.personId)

      const { agent } = await app.asStaff()
      const response = await agent.get(urlFor(world.personId))
      expect(response.status, response.text).toBe(200)
      const rows = (response.body as PunchListResponse).contracts_exempt
      // The caller's OWN contract is still reported — the read is scoped, not emptied.
      expect(rows, 'the caller\'s own contract-day is still reported').toEqual([
        { contract_id: world.contractId, exempt: true },
      ])
      expect(
        rows.map((row) => row.contract_id),
        "the caller's scope decides which contracts this read may name: the clone in the SECOND " +
          'entity is not theirs to read',
      ).not.toContain(cloneId)
    } finally {
      // The clone carries `second.id`, and `cleanup()`'s FK chain does not delete
      // `employment_contract` — so it is removed here or the DELETE on `legal_entity` raises.
      await ownerPool().query('DELETE FROM employment_contract WHERE id = $1', ['EMPC-WSE5-EXEMPT-ENTITY2'])
      await second?.cleanup()
    }
  })
})
