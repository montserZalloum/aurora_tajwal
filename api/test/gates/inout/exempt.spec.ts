import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  payslipLines,
} from '../../fixtures/p5/index.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  dayOf,
  postDeviceImport,
  queueItemsForPerson,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { createTestApp } from '../../support/app.js'

/**
 * `gates/inout/exempt.spec.ts` — PD-673 §12.1 and §12.4, the exempt predicate, and WS-X's
 * consequence: an exempt person's day comes from the ROSTER, so a lone device punch is not a
 * missing half of a shift — it is nothing at all.
 *
 * ## The rule under test
 * §12.1 keeps `person.fingerprint_exempt` as «declares intent, does not disable the device»,
 * and the pairer does not consult it. §12.4 moves the decision into a resolved
 * `fingerprint_exempt_policy` rule — the thing payroll, billing and SS actually branch on — and
 * the attendance paths stop raising exceptions for a person the policy exempts.
 *
 * ## (d) is the sharp end
 * The predicate is PER PERSON, not per contract. So the witness builds ONE person holding a
 * `شهري` contract under the exempt policy AND a `يوميات` contract that is not exempt, and
 * asserts the lone IN is still raised — the exemption is not a blanket mute. §12.4's `per_person`
 * clause is exactly this, and a rule implemented per-contract would silently un-attend a real
 * attendance worker.
 */

const CTX: WriteContext = {
  actorId: 'wsa-wit-exempt',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsa-wit-exempt',
}

const PERIOD = P5_PERIOD_MAY
const ENTRY_DATE = dayOf(PERIOD, 12)

const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

describe('PD-673 · a person passing the exempt predicate raises no attendance exceptions (flips in WS-X/WS-C)', () => {
  let app: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
  })

  it('PD-673 §12.1: a lone device IN for an exempt person raises NO unpaired_punch — their day comes from the roster; the pairer now consults the dated, per-contract predicate', async () => {
    // FIXTURE COMPLETION (WS-X), NOT A WEAKENED ASSERTION. This test's own prose says «a person
    // the policy exempts», but `seedAttendanceRuleLayer()` seeds the exempt policy at its
    // TEMPLATE DEFAULT `standard` (`packages/contracts/src/rules/templates/fingerprint_exempt_policy.ts`),
    // so the world was a `policy_not_fixed` CONFIGURATION CONFLICT under PD-673 R9 and the lone
    // IN was correctly raised. `EXEMPT_RULES` — already defined in this file and already applied
    // to the payroll test below — is what makes the scenario the one this test describes. The
    // assertion is unchanged.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD, fingerprintExempt: true })

    // One punch, no matching OUT, for a person the policy exempts from fingerprint
    // attendance. On a rostered day the roster already says the person was there, so the
    // punch is redundant — not half of a shift.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
    ])
    expect(
      imported.status,
      `the device file must be accepted — got ${imported.status} (${imported.text})`,
    ).toBe(201)

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const open = items.filter((item) => item.status !== 'resolved')

    // §12.4 — the attendance paths stop raising exceptions for an exempt person. Today
    // `pairing.service.ts` does not consult `fingerprint_exempt`, so the lone IN is an
    // `unpaired_punch` and lands on a supervisor's desk for a punch that was never required.
    expect(
      open.map((item) => item.kind),
      'PD-673 §12.4 — a person passing the exempt predicate is not required to punch, so a ' +
        'lone device IN must not raise `unpaired_punch`. Today the pairer ignores the ' +
        'exemption and every exempt person’s first punch lands on a supervisor’s queue',
    ).toEqual([])
  })

  it('PD-673 guard: the same lone IN IS raised for a person who ALSO holds a non-exempt يوميات contract — the predicate is per PERSON, so a real attendance worker is never muted', async () => {
    const { agent } = await app.asStaff()

    // ONE person, TWO contracts: a `شهري` employment under the exempt policy, and a
    // `يوميات` employment that is NOT exempt. The person is flagged exempt; only the policy
    // for their rostered monthly work exempts them.
    const world = await seedInoutWorld({
      period: PERIOD,
      fingerprintExempt: true,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      n: 1,
    })
    // The second contract, same person, but in a DIFFERENT department: two contracts in one
    // department collide with `employment_contract_no_same_post_overlap`, and a witness that
    // dies on that constraint is measuring the wrong rule.
    const otherDept = await seedOrgFixture({ n: 8 })
    await seedContractFixture({
      // A sequence number the world did NOT use: `n` seeds the contract's own id, and reusing
      // the world's 1 collides on `employment_contract_pkey`.
      n: 7,
      personId: world.personId,
      siteId: world.siteId,
      departmentId: otherDept.openDepartmentId,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
    })

    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
    ])
    expect(
      imported.status,
      `the device file must be accepted — got ${imported.status} (${imported.text})`,
    ).toBe(201)

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const kinds = items
      .filter((item) => item.status !== 'resolved')
      .map((item) => item.kind)

    // §12.4's `per_person` clause: the exemption follows the person, but it exempts only the
    // work it covers. A person with a real daily engagement still has to punch for it, so the
    // lone IN is a genuine exception. A per-CONTRACT implementation of the predicate would
    // mute this worker and lose a real day of attendance.
    expect(
      kinds,
      'PD-673 §12.4 `per_person` — the exemption exempts the person, not every contract ' +
        'they hold. With a non-exempt يوميات contract outstanding, the lone IN is a real ' +
        'exception and must still be raised',
    ).toContain('unpaired_punch')
  })

  it('PD-673 §12.2/§12.3: an exempt monthly worker on the fixed-salary policy is PAID the salary with no attendance at all and no classification rows; today the run halts the slip instead', async () => {
    await app.asStaff()
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })

    // No attendance, no punches, no classification: the fixed-salary short-circuit pays the
    // contracted salary on its own (§12.3 / spec §2.3 — `basic = salary`, no OT, no rest
    // entitlement, hours documentary).
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [],
      classify: false,
      fingerprintExempt: true,
    })

    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    const { rows: slips } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [run.run_id, month.person.id],
    )
    const slip = slips[0]
    expect(slip, 'an exempt monthly worker must still get a payslip').toBeDefined()
    // PD-673 §12.3 — the fixed-salary short-circuit is supposed to pay `basic = salary` with
    // no attendance and no classification behind it. Before WS-X the run HALTED the slip
    // (`negative_net`: the fixed path never ran, so gross was 0 while the SS employee
    // deduction stood, leaving the exempt person unpaid for a month they were never required
    // to work a measured day).
    //
    // The status is asserted against the SCHEMA's vocabulary, not the run's
    // (`0504_payslip.sql:58` — `payslip.status IN ('computed','halted','approved','settled',
    // 'held')`; `completed` is a `payroll_run` status and can never be a slip's). After
    // `start()` a non-halted slip is `computed`; approval and settlement are later acts.
    expect(
      slip!.status,
      'PD-673 §12.3 — under `fixed_salary_no_premiums` the salary is paid from the contract ' +
        'with no attendance and no classification. Before WS-X the run halted the slip, so ' +
        'the exempt worker was not paid at all',
    ).toBe('computed')

    const lines = await payslipLines(slip!.id)
    const basic = lines.find((line) => line.line_type === 'basic')
    expect(
      basic,
      'PD-673 §12.3 — under `fixed_salary_no_premiums` the basic line is the SALARY. It must ' +
        'be written from the contract, not derived from attendance the exempt person never ' +
        'records',
    ).toBeDefined()
    // The salary itself, so «not halted» cannot pass on a zero-valued slip.
    expect(
      basic!.amount,
      'PD-673 §12.3 — the exempt worker is PAID the contracted monthly salary from the ' +
        'contract alone',
    ).toBe('600.0000')
    expect(
      lines.filter((line) => line.line_type === 'leave_pay'),
      'PD-673 §12.2 item 3 — leave is inside the fixed salary; a fixed-pay exempt slip ' +
        'carries no separate `leave_pay` on top of it',
    ).toEqual([])
  })
})
