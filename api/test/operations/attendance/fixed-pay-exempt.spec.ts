import { beforeEach, describe, expect, it } from 'vitest'
import type { RuleKind } from '@tajwal/contracts'
import { P5_PERIOD_MAY, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import { supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import { dayOf, seedAttendanceRuleLayer, seedInoutWorld } from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import {
  fixedPayExemptVerdict,
  fixedPayExemptVerdicts,
  fullyExemptPeople,
  isFixedPayExempt,
} from '../../../src/operations/attendance/facts/fixed-pay-exempt.js'

/**
 * PD-673 R9 / study §12.0 — the ONE exempt predicate, dated and per contract.
 *
 * ## The rule under test
 * Exempt means pay that does not depend on time attendance (OD-6), and it is THREE clauses,
 * not one flag:
 *   1. `person.fingerprint_exempt` — the undated person flag;
 *   2. `employment_contract.pay_rate_kind = 'monthly'` — the pay is fixed;
 *   3. the `fingerprint_exempt_policy` RESOLVED ON THAT DATE is `fixed_salary_no_premiums`.
 *
 * ## Why each clause earns its place
 * Clause 2 is what makes a `يوميات` exempt person a CONFIGURATION CONFLICT rather than a
 * business case (§12.0, OD-6): their pay IS attendance-based, so the fixed path must never
 * run for them. Clause 3 is the dating the person flag lacks, and it is why the policy can
 * change mid-month without rewriting history.
 */

const PERIOD = P5_PERIOD_MAY
const FIXED = { fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' } } as const
const STANDARD = { fingerprint_exempt_policy: { enabled: true, policy: 'standard' } } as const

/** A flagged person on a `شهري`/monthly contract — the world that CAN pass the predicate. */
async function exemptWorld(n = 1) {
  return seedInoutWorld({
    period: PERIOD,
    fingerprintExempt: true,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    n,
  })
}

describe('PD-673 §12.0 · isFixedPayExempt — one dated, per-contract predicate', () => {
  beforeEach(async () => {
    await seedAttendanceRuleLayer()
  })

  it('a flagged person on a monthly contract under the fixed policy IS exempt', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world = await exemptWorld()
    const date = dayOf(PERIOD, 12)

    await expect(isFixedPayExempt(world.contractId, date)).resolves.toBe(true)
    const verdict = await fixedPayExemptVerdict(world.contractId, date)
    expect(verdict.exempt, 'all three clauses hold, so there is no failing reason').toBe(true)
    expect(verdict.reason).toBeNull()
  })

  it('the pay-kind clause: a flagged person on a يوميات contract is a CONFIGURATION CONFLICT, not exempt (OD-6, §12.2)', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })
    const verdict = await fixedPayExemptVerdict(world.contractId, dayOf(PERIOD, 12))

    // This is the clause the fixed-pay path's pay-kind check exists to close: without it the
    // fixed short-circuit would pay ONE day's `pay_rate` for a whole month (§12.2).
    expect(verdict.exempt).toBe(false)
    expect(verdict.reason).toBe('pay_not_monthly')
    expect(verdict.payRateKind).toBe('daily')
  })

  it('the person flag: an unflagged person under the fixed policy is NOT exempt (not_flagged)', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world = await seedInoutWorld({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
    })
    const verdict = await fixedPayExemptVerdict(world.contractId, dayOf(PERIOD, 12))
    expect(verdict.exempt).toBe(false)
    expect(verdict.reason).toBe('not_flagged')
  })

  it('the policy clause: the seeded `standard` default is NOT exempt (policy_not_fixed)', async () => {
    // `seedAttendanceRuleLayer` alone leaves the exempt policy at its template default
    // `standard`, which is the phase-0 policy: the day comes from the roster, pay comes from
    // classified attendance. Exemption needs `fixed_salary_no_premiums` on top of it.
    await seedPayrollRuleLayer({ parameters: STANDARD })
    const world = await exemptWorld()
    const verdict = await fixedPayExemptVerdict(world.contractId, dayOf(PERIOD, 12))
    expect(verdict.exempt).toBe(false)
    expect(verdict.reason).toBe('policy_not_fixed')
  })

  it('a policy switched off (`enabled: false`) is NOT exempt', async () => {
    await seedPayrollRuleLayer({
      parameters: { fingerprint_exempt_policy: { enabled: false, policy: 'fixed_salary_no_premiums' } },
    })
    const world = await exemptWorld()
    const verdict = await fixedPayExemptVerdict(world.contractId, dayOf(PERIOD, 12))
    expect(verdict.exempt).toBe(false)
    expect(verdict.reason).toBe('policy_not_fixed')
  })

  it('DATED: a policy change mid-month splits the month — exempt before, not exempt after', async () => {
    // The dating is the point of §12.0: the person flag cannot change by date, so the RESOLVED
    // rule supplies it. Day 12 sits under the fixed set; from the 16th a successor system set
    // governs the day and carries `standard`, so the SAME contract flips with no back-dated
    // edit to the person or the contract.
    await seedPayrollRuleLayer({ parameters: FIXED, effectiveFrom: '2026-01-01' })

    // The successor carries every rule of the incumbent, with the exempt policy switched to
    // `standard` — the only change. A distinct `version`/`ruleSetId` is required: p0's rule-set
    // id is one FIXED id per version, so two supersedes at the same version collide.
    const { rows: active } = await ownerPool().query<{
      kind: RuleKind
      targeting: Record<string, unknown>
      priority: number
      scope_level: number
      template_id: string
      parameters: Record<string, unknown>
    }>(
      `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
         FROM rule r JOIN rule_set s ON s.id = r.rule_set_id
        WHERE s.kind = 'system' AND s.status = 'active'`,
    )
    const successor = active.map((rule, index) => ({
      // p0's rule id is one FIXED id per kind, so the successor's rows need their own —
      // otherwise the second supersede collides on `rule_pkey`.
      id: `RULEwsx1dated${String(index).padStart(4, '0')}`,
      kind: rule.kind,
      targeting: rule.targeting as never,
      priority: rule.priority,
      scopeLevel: rule.scope_level as never,
      templateId: rule.template_id,
      parameters:
        rule.kind === 'fingerprint_exempt_policy'
          ? { ...rule.parameters, policy: 'standard' }
          : rule.parameters,
    }))
    await supersedeActiveSystemRuleSetFixture(successor, {
      effectiveFrom: '2026-05-16',
      version: 7,
      ruleSetId: 'SETwsx1dated0000000000000000',
    })

    const world = await exemptWorld()
    const contractId = world.contractId

    await expect(isFixedPayExempt(contractId, dayOf(PERIOD, 12))).resolves.toBe(true)
    await expect(isFixedPayExempt(contractId, dayOf(PERIOD, 15))).resolves.toBe(true)
    await expect(isFixedPayExempt(contractId, dayOf(PERIOD, 16))).resolves.toBe(false)
    await expect(isFixedPayExempt(contractId, dayOf(PERIOD, 31))).resolves.toBe(false)

    const before = await fixedPayExemptVerdict(contractId, dayOf(PERIOD, 15))
    expect(before.reason).toBeNull()
    const after = await fixedPayExemptVerdict(contractId, dayOf(PERIOD, 16))
    expect(after.reason).toBe('policy_not_fixed')
  })

  it('the batched form returns a verdict per contract-day across a range', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world = await exemptWorld()
    const from = dayOf(PERIOD, 10)
    const to = dayOf(PERIOD, 14)
    const verdicts = await fixedPayExemptVerdicts([world.contractId], from, to)

    expect(verdicts.size, 'one verdict per day in the inclusive range').toBe(5)
    for (const date of [10, 11, 12, 13, 14]) {
      expect(verdicts.get(`${world.contractId}|${dayOf(PERIOD, date)}`)?.exempt).toBe(true)
    }
  })

  it('the batched form and the single form AGREE — one implementation, two shapes', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world = await exemptWorld()
    const date = dayOf(PERIOD, 20)
    const single = await fixedPayExemptVerdict(world.contractId, date)
    const batched = await fixedPayExemptVerdicts([world.contractId], date, date)
    expect(batched.get(`${world.contractId}|${date}`)).toEqual(single)
  })

  it("pairing's per-person rule: a flagged person who ALSO holds a يوميات contract is NOT fully exempt", async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world = await exemptWorld()
    const otherDept = await seedOrgFixture({ n: 8 })
    await seedContractFixture({
      n: 7,
      personId: world.personId,
      siteId: world.siteId,
      departmentId: otherDept.openDepartmentId,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })
    const date = dayOf(PERIOD, 12)

    // R9: pairing has no contract, so it skips the punch-keyed items only when EVERY live
    // contract passes. The daily contract still needs the evidence, so the item is raised —
    // the property `gates/inout/exempt.spec.ts`'s guard (d) pins end to end.
    const people = await fullyExemptPeople([{ personId: world.personId, date }])
    expect(people.get(`${world.personId}|${date}`)).toBe(false)
  })

  it("pairing's per-person rule: a lone monthly exempt contract IS fully exempt", async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    const world = await exemptWorld()
    const date = dayOf(PERIOD, 12)
    const people = await fullyExemptPeople([{ personId: world.personId, date }])
    expect(people.get(`${world.personId}|${date}`)).toBe(true)
  })

  it('an unknown contract is never granted the exemption', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED })
    await expect(isFixedPayExempt('EMPC-does-not-exist', dayOf(PERIOD, 12))).resolves.toBe(false)
  })
})
