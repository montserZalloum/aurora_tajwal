import {
  absencePolicyParameters,
  gracePolicyParameters,
  latenessPolicyParameters,
  type AttendanceDayFact,
  type RuleKind,
} from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { attendanceDayFacts, summariseAttendanceDays } from '../../../src/operations/attendance/index.js'
import { createGridService } from '../../../src/operations/attendance/index.js'
import { seedRuleTemplates, templateId } from '../../../db/seed/templates.js'
import { activateSeededRuleSet, seedDraftRuleSet, target, type RuleSpec } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { JULY, dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { seedLeaveRequestFixture, seedLeaveTypesFixture } from '../../fixtures/p5/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase 1 of the attendance-policy work — the day facts G-21 consumes (24 Sep 2026).
 *
 * Every number here comes from a RESOLVED rule: the grace from `grace_policy`, the counting
 * model from `lateness_policy.count_mode`, the incomplete-day treatment from
 * `absence_policy.incomplete_day`. Both counting models are exercised on the same arrival,
 * a policy that is absent is exercised as `not_assessed` (never a guessed default), and a
 * commercial-contract rule is shown to win over the system floor — so a hard-coded grace,
 * a hard-coded model or a subject that ignores the commercial contract all fail here.
 *
 * The cover is an 8-hour `07:00`–`15:00` shift every day of July 2026 except the rest days
 * named per case; the witness arrival is 07:23 on 6 July (G-21's own 07:23).
 */

const DAY = dateOf(JULY, 6)

type Policies = {
  grace?: Record<string, unknown> | null
  lateness?: Record<string, unknown> | null
  absence?: Record<string, unknown> | null
  extra?: RuleSpec[]
}

function systemRule(kind: RuleKind, parameters: Record<string, unknown>): RuleSpec {
  return {
    kind,
    targeting: target('legal_entity', 'eq', 'TAJWAL'),
    scopeLevel: 0,
    templateId: templateId(kind),
    parameters,
  }
}

/** A fresh system set; `null` leaves a kind OUT, so «no policy in effect» is expressible. */
async function activatePolicies(policies: Policies = {}): Promise<string[]> {
  await seedRuleTemplates()
  const rules: RuleSpec[] = []
  if (policies.grace !== null) rules.push(systemRule('grace_policy', gracePolicyParameters.parse(policies.grace ?? {})))
  if (policies.lateness !== null) {
    rules.push(systemRule('lateness_policy', latenessPolicyParameters.parse(policies.lateness ?? {})))
  }
  if (policies.absence !== null) {
    rules.push(systemRule('absence_policy', absencePolicyParameters.parse(policies.absence ?? {})))
  }
  rules.push(...(policies.extra ?? []))
  const { id, ruleIds } = await seedDraftRuleSet({ rules })
  await activateSeededRuleSet(id)
  return ruleIds
}

async function scopeFor(): Promise<ScopeContext> {
  const org = await seedOrgFixture()
  return {
    principal: { userAccountId: 'day-facts', realm: 'staff', roles: [], permissions: [], legalEntityId: org.legalEntityId },
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
    asOf: dateOf(JULY, 31),
  }
}

async function coveredContract(options: { restDates?: string[]; n?: number; fingerprintExempt?: boolean } = {}) {
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n: options.n ?? 1, fingerprintExempt: options.fingerprintExempt })
  const contract = await seedContractFixture({ n: options.n ?? 1, personId: person.id })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: JULY, restDates: options.restDates })
  return { org, contract }
}

/** A present day: a punch pair from `inTime` to 15:00 and a record carrying its payable hours. */
async function presentDay(contract: { id: string; personId: string }, departmentId: string, date: string, inTime: string) {
  const pair = await seedPunchPairFixture({
    inAt: ammanInstant(date, inTime),
    outAt: ammanInstant(date, '15:00'),
    entryDate: date,
    personId: contract.personId,
    employmentContractId: contract.id,
  })
  const seconds = pair.duration_seconds ?? 0
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId,
    entryDate: date,
    deviceSeconds: seconds,
    payableSeconds: seconds,
    punchPairId: pair.id,
  })
  expect(record.outOfRoster).toBe(false)
  return record
}

async function factOn(ctx: ScopeContext, contractId: string, date: string): Promise<AttendanceDayFact> {
  const [fact] = await attendanceDayFacts(ctx, { employmentContractIds: [contractId], from: date, to: date })
  if (!fact) throw new Error(`no fact for ${contractId} on ${date}`)
  return fact
}

describe('attendance day facts — lateness is counted by the resolved policy', () => {
  it('from_shift_start (the seeded default): 07:23 on a 07:00 shift with a 15-minute grace counts 23 minutes', async () => {
    const ruleIds = await activatePolicies()
    const ctx = await scopeFor()
    const { org, contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, DAY, '07:23')

    const fact = await factOn(ctx, contract.id, DAY)
    expect(fact.status).toBe('present')
    expect(fact.lateness).toMatchObject({
      expected_start: '07:00',
      late_seconds: 23 * 60,
      counted_seconds: 23 * 60,
      within_grace: false,
      grace_minutes: 15,
      count_mode: 'from_shift_start',
      grace_rule_id: ruleIds[0],
      lateness_rule_id: ruleIds[1],
    })
  })

  it('beyond_grace: the same arrival counts only the 8 minutes past the grace', async () => {
    await activatePolicies({ lateness: { count_mode: 'beyond_grace' } })
    const ctx = await scopeFor()
    const { org, contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, DAY, '07:23')

    expect((await factOn(ctx, contract.id, DAY)).lateness).toMatchObject({ late_seconds: 23 * 60, counted_seconds: 8 * 60 })
  })

  it('inside the grace the day counts zero and says so; on time is zero and not «within grace»', async () => {
    await activatePolicies()
    const ctx = await scopeFor()
    const { org, contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, DAY, '07:10')
    await presentDay(contract, org.openDepartmentId, dateOf(JULY, 7), '06:55')

    expect((await factOn(ctx, contract.id, DAY)).lateness).toMatchObject({
      late_seconds: 10 * 60,
      counted_seconds: 0,
      within_grace: true,
    })
    expect((await factOn(ctx, contract.id, dateOf(JULY, 7))).lateness).toMatchObject({
      late_seconds: 0,
      counted_seconds: 0,
      within_grace: false,
    })
  })

  it('the grace is READ: a grace rule at 30 minutes forgives 07:23', async () => {
    await activatePolicies({ grace: { lateness_grace_minutes: 30 } })
    const ctx = await scopeFor()
    const { org, contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, DAY, '07:23')
    expect((await factOn(ctx, contract.id, DAY)).lateness).toMatchObject({ counted_seconds: 0, grace_minutes: 30 })
  })

  it('no grace (the rule switched off) counts from the first minute', async () => {
    await activatePolicies({ grace: { enabled: false } })
    const ctx = await scopeFor()
    const { org, contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, DAY, '07:10')
    expect((await factOn(ctx, contract.id, DAY)).lateness).toMatchObject({
      counted_seconds: 10 * 60,
      grace_minutes: 0,
      grace_rule_id: null,
    })
  })

  it('no lateness_policy in effect: the present day says «no policy», never a guessed count', async () => {
    await activatePolicies({ lateness: null })
    const ctx = await scopeFor()
    const { org, contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, DAY, '07:23')

    const fact = await factOn(ctx, contract.id, DAY)
    expect(fact.status).toBe('present')
    expect(fact.lateness).toBeNull()
    expect(fact.lateness_not_assessed).toBe('no_policy')
  })

  it('a commercial-contract lateness rule wins over the system floor (the shared runtime subject)', async () => {
    const org = await seedOrgFixture()
    const ruleIds = await activatePolicies({
      extra: [
        {
          kind: 'lateness_policy',
          targeting: target('commercial_contract', 'eq', org.commercialContractId),
          scopeLevel: 2,
          templateId: templateId('lateness_policy'),
          parameters: latenessPolicyParameters.parse({ count_mode: 'beyond_grace' }),
        },
      ],
    })
    const ctx = await scopeFor()
    const { contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, DAY, '07:23')

    expect((await factOn(ctx, contract.id, DAY)).lateness).toMatchObject({
      counted_seconds: 8 * 60,
      count_mode: 'beyond_grace',
      lateness_rule_id: ruleIds[3],
    })
  })
})

/**
 * The SUBJECT of an `attribution_ambiguous` item, which the hold genuinely needs since PD-673.
 *
 * The item is raised by step 4 of the chain about «the UNATTRIBUTED punch pair(s) on this
 * person-day» — that is the decision a human is being asked to make, and the only thing the
 * item's one admissible resolution can act on. PD-673's ruling (3 Oct 2026) is therefore also a
 * reading rule, not only a writer rule: «a hold whose subject no longer exists is stale and must
 * not hold a day», and `loadHoldingItems` in `facts/day-facts.ts` applies it with the very
 * predicate `assignAttributionContracts` refuses on. A row with no `employment_contract_id` IS
 * that subject; without one, these two tests were asserting that an empty shell holds a day,
 * which is the defect they would have been protecting.
 */
async function unattributedPair(contract: { id: string; personId: string }, date: string) {
  const pair = await seedPunchPairFixture({
    inAt: ammanInstant(date, '08:00'),
    outAt: ammanInstant(date, '15:00'),
    entryDate: date,
    personId: contract.personId,
  })
  expect(pair.employment_contract_id, 'the pair is unattributed — that is the subject').toBeNull()
  return pair
}

describe('attendance day facts — absence, and the days that can never be one', () => {
  it('an unattended work day is absent, judged by the absence rule; post-cut-over it is not even a record', async () => {
    const ruleIds = await activatePolicies()
    const ctx = await scopeFor()
    const { contract } = await coveredContract()

    const empty = await factOn(ctx, contract.id, DAY)
    expect(empty).toMatchObject({ status: 'absent', absence_rule_id: ruleIds[2], pending_reasons: [] })
    // PD-673 R10: an unattended work day is a DAY STATE, so there is no row behind it at all.
    // The case used to seed `deviceSeconds: 0, payableSeconds: 0` and lean on the verdict;
    // after cut-over that is not a record — `attendance_record_has_effective_segment` refuses
    // a segment-less one at COMMIT — so the seed is gone and the SAME protected behaviour is
    // carried by the reader instead: `day-facts.ts` already treats «no record, or zero hours
    // only» alike (`status: 'absent'`), and the row count below is what makes the two
    // indistinguishable to a client.
    const { rows } = await ownerPool().query<{ records: string }>(
      `SELECT count(*)::text AS records
         FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])`,
      [contract.id, [DAY, dateOf(JULY, 7)]],
    )
    expect(rows[0]?.records, 'zero hours are a day state, never a record').toBe('0')
    expect(
      (await factOn(ctx, contract.id, dateOf(JULY, 7))).status,
      'zero hours never count as attendance',
    ).toBe('absent')
  })

  it('an unresolved review item holds the day as pending by default, and as absent when the policy says so', async () => {
    await activatePolicies()
    const ctx = await scopeFor()
    const { contract } = await coveredContract()
    await unattributedPair(contract, DAY)
    await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: contract.personId, entry_date: DAY },
    })

    expect(await factOn(ctx, contract.id, DAY)).toMatchObject({
      status: 'pending',
      pending_reasons: ['attribution_ambiguous'],
    })
  })

  it('incomplete_day = absent counts the held day as an absence, naming what held it', async () => {
    await activatePolicies({ absence: { incomplete_day: 'absent' } })
    const ctx = await scopeFor()
    const { contract } = await coveredContract()
    await unattributedPair(contract, DAY)
    await seedReviewQueueItemFixture({
      kind: 'attribution_ambiguous',
      subjectRef: { person_id: contract.personId, entry_date: DAY },
    })
    expect(await factOn(ctx, contract.id, DAY)).toMatchObject({
      status: 'absent',
      pending_reasons: ['attribution_ambiguous'],
    })
  })

  it('no absence_policy in effect: the day is «not assessed», never absent', async () => {
    await activatePolicies({ absence: null })
    const ctx = await scopeFor()
    const { contract } = await coveredContract()
    expect(await factOn(ctx, contract.id, DAY)).toMatchObject({ status: 'not_assessed', absence_rule_id: null })
  })

  it('rest, approved leave, fingerprint exemption, outside the contract and a day not yet over are never absences', async () => {
    await activatePolicies()
    const ctx = await scopeFor()
    const { contract } = await coveredContract({ restDates: [dateOf(JULY, 10)] })
    const types = await seedLeaveTypesFixture()
    await seedLeaveRequestFixture({
      personId: contract.personId,
      contractId: contract.id,
      leaveTypeId: types.ANNUAL as string,
      from: dateOf(JULY, 13),
      to: dateOf(JULY, 14),
      days: 2,
      status: 'approved',
    })
    expect((await factOn(ctx, contract.id, dateOf(JULY, 10))).status).toBe('rest')
    expect((await factOn(ctx, contract.id, dateOf(JULY, 13))).status).toBe('leave')

    const exempt = await coveredContract({ n: 2, fingerprintExempt: true })
    // PD-673 R9 / §12.0 — `exempt` now comes from the ONE dated, per-contract predicate, not
    // from the bare person flag: a flagged person is exempt only when their contract is
    // `monthly` AND the resolved `fingerprint_exempt_policy` is `fixed_salary_no_premiums`.
    // This spec's rule set carries no exempt policy rule at all, so the predicate reads
    // `policy_missing_on_date` — a CONFIGURATION CONFLICT (OD-6), which is attendance-based
    // and therefore judgeable as an absence. The exempt half itself is pinned in
    // `fixed-pay-exempt.spec.ts` and end to end in `gates/inout/exempt.spec.ts`.
    expect((await factOn(ctx, exempt.contract.id, DAY)).status).toBe('absent')

    const late = await seedContractFixture({ n: 3, effectiveFrom: dateOf(JULY, 20) })
    expect((await factOn(ctx, late.id, DAY)).status).toBe('not_employed')

    const unrostered = await seedContractFixture({ n: 4 })
    expect((await factOn(ctx, unrostered.id, DAY)).status).toBe('not_rostered')

    const future = await seedContractFixture({ n: 5 })
    await seedRosterCoverFixture({ contractIds: [future.id], period: '2030-01' })
    expect((await factOn(ctx, future.id, '2030-01-07')).status).toBe('upcoming')
  })

  it('the month summary counts late minutes, late days and absences from the same facts', async () => {
    await activatePolicies()
    const ctx = await scopeFor()
    const { org, contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, dateOf(JULY, 1), '07:23')
    await presentDay(contract, org.openDepartmentId, dateOf(JULY, 2), '07:05')
    await presentDay(contract, org.openDepartmentId, dateOf(JULY, 3), '07:40')

    const facts = await attendanceDayFacts(ctx, {
      employmentContractIds: [contract.id],
      from: dateOf(JULY, 1),
      to: dateOf(JULY, 5),
    })
    expect(summariseAttendanceDays(facts)).toEqual({
      present_days: 3,
      absent_days: 2,
      pending_days: 0,
      not_assessed_days: 0,
      late_days: 2,
      late_seconds: (23 + 40) * 60,
      lateness_not_assessed_days: 0,
      absent_dates: [dateOf(JULY, 4), dateOf(JULY, 5)],
      pending_dates: [],
    })
  })
})

describe('T-4 consumes the facts (G-21)', () => {
  it('the person-month carries each day’s fact and the strip/person summaries', async () => {
    await activatePolicies()
    const ctx = await scopeFor()
    const { org, contract } = await coveredContract()
    await presentDay(contract, org.openDepartmentId, DAY, '07:23')

    const month = await createGridService().personMonth(ctx, { person: contract.personId, period: JULY, include_superseded: false })
    const strip = month.rows[0]
    expect(strip?.cells.find((cell) => cell.date === DAY)?.attendance).toMatchObject({
      status: 'present',
      lateness: { counted_seconds: 23 * 60 },
    })
    expect(strip?.attendance).toMatchObject({ present_days: 1, late_days: 1, late_seconds: 23 * 60, absent_days: 30 })
    expect(month.attendance).toEqual(strip?.attendance)
  })
})
