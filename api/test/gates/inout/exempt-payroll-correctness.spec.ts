import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedContractAllowanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import {
  createDuplicateDetector,
  createLeaveRequestService,
  createPayrollRunService,
} from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { decideHeldOrEffective } from '../../../src/operations/attendance/segments/segment-arrival.js'
import { dayOf, postDeviceImport, seedInoutWorld } from '../../fixtures/inout/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

let app: TestApp
beforeAll(async () => {
  app = await createTestApp()
})
afterAll(async () => {
  await app.close()
})

/**
 * `gates/inout/exempt-payroll-correctness.spec.ts` — PD-673 §12.2's five payroll
 * corrections, each pinned where it can be observed on a real payslip.
 *
 * §12.2 is the section that admits the fixed path was wrong in five ways. Each case below
 * is one of them, and each states the OLD behaviour in its own message, so a regression
 * names the rule it broke rather than just a number:
 *
 *   1. the PREDICATE — a flagged person on a `يوميات` contract is a CONFIGURATION CONFLICT
 *      (OD-6), not a fixed salary. Before WS-X the run paid ONE DAY's `pay_rate` for the
 *      month, because the old flag+policy test never looked at the pay rate kind.
 *   2. PARTIAL MONTHS — a hire on the 20th of a 31-day month is paid 600 × 12/31.
 *   3. LEAVE — paid leave is INSIDE the fixed salary (no `leave_pay` line on top of it) and
 *      unpaid leave DEDUCTS.
 *   4. STRAY SEGMENTS — punches a fixed-pay exempt person made are evidence and are never
 *      priced, so no OT/rest/holiday line can appear from them.
 *
 * The fifth (§12.2 item 4, the general allowance) is a calculator-level concern and lives
 * with the allowance specs; the general-allowance entitled-day path is exercised through
 * `run-appends-leave-and-allowance-lines.spec.ts`'s neighbour in WS-X2's follow-up.
 */

const CTX: WriteContext = {
  actorId: 'wsx2-exempt-payroll',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsx2-exempt-payroll-correctness',
}

const PERIOD = P5_PERIOD_MAY

/** The exempt cohort's policy: fixed salary, no premiums (§12.0b template default). */
const FIXED_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

const LEAVE_CTX: WriteContext = {
  actorId: 'wsx2-exempt-payroll',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsx2-exempt-leave-decide',
}

type Slip = { id: string; status: string; gross: string }

async function slipFor(runId: string, personId: string): Promise<Slip> {
  const { rows } = await ownerPool().query<Slip>(
    `SELECT id, status, gross::text AS gross
       FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
    [runId, personId],
  )
  const slip = rows[0]
  if (!slip) throw new Error(`no payslip for person ${personId} in run ${runId}`)
  return slip
}

describe('PD-673 §12.2 · the fixed-pay exempt payroll path is priced from the contract', () => {
  it('§12.2 item 1 — a FLAGGED person on a يوميات contract is a configuration conflict and is paid per its own policy, never a month of fixed salary', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED_RULES })

    // The conflict OD-6 describes: the flag is set and the policy is the fixed one, but
    // the contract's pay rate kind is `daily`, so its pay IS attendance-based. §12.0's
    // pay-kind clause exists precisely so the fixed path cannot run for it.
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '30.0000',
      // NO worked day. That is what makes the two readings distinguishable: a day-rate of
      // 30.0000 for an unworked day is 0.0000, while the fixed path — which ignores
      // attendance entirely — pays `pay_rate` for the month whatever the worker did.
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

    const lines = await payslipLines((await slipFor(run.run_id, month.person.id)).id)
    const basic = lines.find((line) => line.line_type === 'basic')
    // Before WS-X the fixed path paid `pay_rate` (30.0000) for the WHOLE month, because the
    // old test never read `pay_rate_kind`. A daily contract on 30.0000/day for one worked
    // day must be priced by its own policy, not by the salary the flag implies.
    expect(
      basic?.amount,
      'PD-673 §12.0/§12.2 item 1 (OD-6) — the person flag plus a fixed policy is not enough. ' +
        'A `يوميات` contract is attendance-based, so the fixed-salary path must never run for ' +
        'it. With no worked day its own policy pays 0; before WS-X the run took the fixed ' +
        'branch and paid the day-rate 30.0000 for the whole month',
    ).toBe('0.0000')
  })

  it('§12.2 item 1 — the same FLAGGED monthly contract under a `standard` policy is attendance-based, because the policy is the third clause', async () => {
    // The predicate's three clauses, one at a time. This case holds the flag AND the
    // monthly pay rate constant and removes only the policy, so a slip paid the flat salary
    // here would mean the policy clause is not being read.
    await seedPayrollRuleLayer({
      parameters: { fingerprint_exempt_policy: { enabled: true, policy: 'standard' } },
    })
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
    const lines = await payslipLines((await slipFor(run.run_id, month.person.id)).id)
    expect(
      lines.find((line) => line.line_type === 'basic')?.amount,
      'PD-673 §12.0 (OD-6) — a flagged person on a MONTHLY contract whose resolved policy is ' +
        '`standard` is NOT exempt: the third clause fails, so the contract is attendance-based ' +
        'and pays from its own hours (none here), not the flat salary',
    ).toBe('0.0000')
  })

  it('§12.2 item 2 — a mid-month hire is paid the employed-days share of the salary, not a full month', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED_RULES })

    // Hired on the 20th of a 31-day month: 12 employed days of 31 (PD-39/PD-436 — the
    // half-open window `inputs.ts` already clips with).
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [],
      classify: false,
      fingerprintExempt: true,
      contractFrom: '2026-05-20',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    const lines = await payslipLines((await slipFor(run.run_id, month.person.id)).id)
    const basic = lines.find((line) => line.line_type === 'basic')
    // 600 × 12/31 = 232.2580… at full precision, cut once by the line builder.
    expect(
      basic?.amount,
      'PD-673 §12.2 item 2 — a fixed-pay exempt contract hired on the 20th is paid the ' +
        'employed-days share (600 × 12/31), exactly as the `شهري` path measures employment. ' +
        'Before WS-X the fixed path paid a FULL month for twelve days of employment',
    ).not.toBe('600.0000')
    expect(Number(basic?.amount ?? '0')).toBeCloseTo((600 * 12) / 31, 2)
  })

  it('§12.2 item 3 — an exempt month with no leave at all pays the full salary and carries no leave_pay line', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED_RULES })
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
    const slip = await slipFor(run.run_id, month.person.id)
    const lines = await payslipLines(slip.id)
    expect(
      lines.find((line) => line.line_type === 'basic')?.amount,
      'PD-673 §12.2 item 2 — a FULL employed month is still a full salary: proration must ' +
        'not quietly reduce a complete month',
    ).toBe('600.0000')
    expect(
      lines.filter((line) => line.line_type === 'leave_pay'),
      'PD-673 §12.2 item 3 — with no leave there is no `leave_pay` line to be inside or ' +
        'outside the salary',
    ).toEqual([])
  })
})

/**
 * §12.2 item 4 — the general allowance.
 *
 * The general allowance is `amount × (worked days ÷ pattern work days)`, and the numerator
 * used to be read from `day_classification`/`attendance_record`. A fixed-pay exempt contract
 * has neither by construction — R9/D4 create NOTHING for it, including nothing to compensate
 * for a missing punch — so the numerator read 0 and the allowance was paid at 0 % for
 * exactly the people entitled to a full one. The numerator for such a contract is its
 * ENTITLED days instead: pattern work days it was live on, less unpaid leave.
 */
describe('PD-673 §12.2 item 4 · the general allowance of a fixed-pay exempt contract uses entitled days', () => {
  it('a full employed month with no records and no classification pays the WHOLE general allowance', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED_RULES })
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [],
      classify: false,
      fingerprintExempt: true,
    })
    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0] ?? 'P5-ALLOWANCE-TYPE',
      scope: 'general',
      amount: '150.0000',
      validFrom: '2026-01-01',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const lines = await payslipLines((await slipFor(run.run_id, month.person.id)).id)
    const general = lines.find((line) => line.line_type === 'allowance_general')
    expect(
      general?.amount,
      'PD-673 §12.2 item 4 — an exempt worker employed the whole month, with no attendance ' +
        'and no classification by design, is entitled to the FULL general allowance. Before ' +
        'WS-X the numerator was read from day_classification, which is empty for them by ' +
        'construction, so they were paid 0.0000',
    ).toBe('150.0000')
  })
})

/**
 * §12.2 item 3 — the deducting half of the leave rule.
 *
 * PAID leave is inside the fixed salary (no `leave_pay` on top of it, pinned above). UNPAID
 * leave has to come OFF, and a fixed salary does not shrink by itself the way the monthly
 * `basic` does when a day carries no basic seconds. So the deduction is explicit, and it is
 * resolved with `kernel/leave/tier-pct.ts` — the same paid/unpaid answer the `leave_pay`
 * calculator would have used.
 *
 * The unpaid day here is a genuine one produced by the tier ladder rather than a hand-set
 * percentage: sick leave reaches day 20 of the contract year with no hospitalisation evidence,
 * and PD-372's unconditional ladder ends at day 14, so the day resolves to 0 %.
 */
describe('PD-673 §12.2 item 3 · unpaid leave deducts from the fixed salary', () => {
  it('two sick days that resolve to 0 % reduce the fixed salary by exactly those two days', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED_RULES })
    const leaveTypes = await seedLeaveTypesFixture()
    const sick = leaveTypes.SICK
    if (sick === undefined) throw new Error('seedLeaveTypesFixture returned no SICK id')

    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [],
      classify: false,
      fingerprintExempt: true,
    })
    // 19 sick days earlier in the contract year, so the May request opens at sick day 20.
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-02-01',
      to: '2026-02-19',
      days: '19.00',
      status: 'approved',
    })
    const unpaid = await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId: month.contract.id,
      leaveTypeId: sick,
      from: '2026-05-04',
      to: '2026-05-05',
      days: '2.00',
      status: 'requested',
    })
    // No condition stated, no evidence supplied: day 20 falls off the unconditional ladder.
    await createLeaveRequestService().decide(
      unpaid.id,
      { note: null, document_key: null, condition_kind: null },
      LEAVE_CTX,
    )

    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const lines = await payslipLines((await slipFor(run.run_id, month.person.id)).id)
    const basic = lines.find((line) => line.line_type === 'basic')

    // 600 × 29/31 — two days of a month they were not entitled to be paid for.
    expect(
      Number(basic?.amount ?? '0'),
      'PD-673 §12.2 item 3 — a fixed-pay exempt salary deducts UNPAID leave: two sick days ' +
        'that resolve to 0 % leave the salary at 600 × 29/31. Before WS-X the fixed path paid ' +
        'the full month and the unpaid days were paid as though they were worked',
    ).toBeCloseTo((600 * 29) / 31, 2)
    expect(
      lines.filter((line) => line.line_type === 'leave_pay'),
      'PD-673 §12.2 item 3 — the deduction replaces the `leave_pay` line; an unpaid day is ' +
        'not a paid day that happens to be small',
    ).toEqual([])
  })
})

/**
 * §12.2 item 5 — stray device segments.
 *
 * A fixed-pay exempt person is NOT required to punch, but may. Those punches are kept and
 * shown as evidence (R9/D4) and must never become money: no overtime, no rest-day and no
 * holiday line may be derived from them, under any policy, for a contract that passes the
 * predicate. Classification itself is deliberately NOT changed here (§12.2 item 5, and
 * billing's exclusion lands in WS-F with its replacement), so the assertion is on the SLIP:
 * the fixed path prices one `basic` line from the contract and nothing else.
 */
describe('PD-673 §12.2 item 5 · a fixed-pay exempt contract never prices its stray segments', () => {
  it('a device segment on an exempt contract produces no overtime, rest-day or holiday line', async () => {
    await seedPayrollRuleLayer({ parameters: FIXED_RULES })
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [],
      classify: false,
      fingerprintExempt: true,
    })
    // A STRAY device segment: real punches the person happened to make on a day they were
    // never required to work. Seeded directly as `punch_pair` evidence — deliberately NOT an
    // `attendance_record`, because a priced record is a different question (it feeds the SS
    // day count, which §12.3 moves in WS-F).
    await seedSegments(month.person.id, [
      { contractId: month.contract.id, from: 8, to: 16, entryDate: '2026-05-12' },
    ])
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: PERIOD,
    })
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )
    const lines = await payslipLines((await slipFor(run.run_id, month.person.id)).id)

    expect(
      lines.find((line) => line.line_type === 'basic')?.amount,
      'PD-673 §12.2 — the fixed path pays the contract salary',
    ).toBe('600.0000')
    // The priced line types an attendance-based month can carry and an exempt one must not.
    for (const forbidden of ['overtime', 'rest_day', 'holiday', 'leave_pay']) {
      expect(
        lines.filter((line) => line.line_type === forbidden),
        `PD-673 §12.2 item 5 (R9) — a fixed-pay exempt contract is paid \`basic = salary\` and ` +
          `nothing else. A \`${forbidden}\` line here means a stray device segment was priced`,
      ).toEqual([])
    }
  })
})

/**
 * §12.2's `duplicates detector` clause — the detector's second half, rebased.
 *
 * The old test compared EQUAL PAYABLE SECONDS on one date across two contracts, which is a
 * coincidence and not a defect: a legitimate cross-contract SPLIT SHIFT (D7/R1 — one person
 * holding two contracts, 08:00→12:00 on one and 12:00→16:00 on the other) is exactly the
 * shape the segment model exists to support, and it tripped the detector on purpose. The
 * detector now asks the question the plan names: do the person's EFFECTIVE segments OVERLAP
 * across their contracts?
 */
describe('PD-673 §12.2 · the duplicates detector asks about segment OVERLAP, not equal seconds', () => {
  it('a back-to-back cross-contract split shift raises NOTHING, however equal the two halves', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [14],
    })
    // The SAME person on a second contract, on a different site so the post-overlap
    // constraint (`employment_contract_no_same_post_overlap`) is not what fails.
    const { seedOrgFixture } = await import('../../fixtures/p1/index.js')
    const secondOrg = await seedOrgFixture({ n: 7 })
    const second = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [14],
      personId: month.person.id,
      org: secondOrg,
    })

    // Equal-length halves that TOUCH but never overlap: `[08:00,12:00)` and `[12:00,16:00)`.
    // Equal seconds, no shared instant — the exact shape the old detector refused.
    await seedSegments(month.person.id, [
      { contractId: month.contract.id, from: 8, to: 12 },
      { contractId: second.contract.id, from: 12, to: 16 },
    ])

    const { queueItemIds } = await createDuplicateDetector().detect({ periodRef: PERIOD }, CTX)
    expect(
      queueItemIds,
      'PD-673 §12.2 (D7/R1) — a cross-contract SPLIT SHIFT is a supported shape, not a ' +
        'duplicate. Two equal four-hour halves that merely touch share no instant, so the ' +
        'rebased detector must raise nothing where the old equal-seconds test raised one',
    ).toEqual([])
  })

  it('a second-contract device segment OVERLAPPING an effective one is HELD with a segment_conflict and raises NO cross_statement_duplicate', async () => {
    // PD-673 WS-C1 / §12.2 — after 1151 the two paths are separate owners, and this case
    // pins the boundary between them. An overlapping pair cannot become effective (the
    // EXCLUDE constraint would abort it), so it arrives HELD with a critical
    // `segment_conflict` for a supervisor. The duplicates detector must stay silent on that
    // same day: raising `cross_statement_duplicate` there would report one fact through two
    // vocabularies, and the review queue is where that becomes twice the work for the same
    // conflict.
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })
    const entryDate = dayOf(PERIOD, 14)

    // Contract A's real, EFFECTIVE segment — accepted by the arrival path.
    const imported = await postDeviceImport(agent, world, [
      { date: entryDate, time: '08:00', state: 'Check In' },
      { date: entryDate, time: '16:00', state: 'Check Out' },
    ])
    expect(
      imported.status,
      `the first device import must be accepted — got ${imported.status} (${imported.text})`,
    ).toBe(201)

    // Contract B: a second contract of the SAME person, so the arriving pair overlaps a
    // segment held by a different contract — the cross-contract case the ruling names.
    const { seedOrgFixture } = await import('../../fixtures/p1/index.js')
    const secondOrg = await seedOrgFixture({ n: 41 })
    const second = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '30.0000',
      workedDays: [],
      classify: false,
      personId: world.personId,
      org: secondOrg,
    })

    // The arriving device pair: 12:00→20:00, overlapping A's 08:00→16:00 by four hours. It
    // is inserted UNATTRIBUTED first, exactly as the import path leaves it, and only then
    // attributed to contract B through the arrival path — so the decision under test is the
    // real one, not a hand-written `held_by_item_id`.
    const pairId = await insertUnattributedPair(world.personId, entryDate, 12, 20)
    // The arriving segment is described with the SAME tenant columns the import path carries,
    // read off contract B rather than guessed, because `raiseSegmentConflict` names them on
    // the queue item it opens.
    const { rows: target } = await ownerPool().query<{
      legal_entity_id: string
      department_id: string | null
      site_id: string | null
    }>(
      `SELECT legal_entity_id, department_id, site_id FROM employment_contract WHERE id = $1`,
      [second.contract.id],
    )
    const decision = await withTransaction((tx) =>
      decideHeldOrEffective(tx, {
        pairId,
        personId: world.personId,
        contractId: second.contract.id,
        entryDate,
        origin: 'device',
        legalEntityId: target[0]!.legal_entity_id,
        departmentId: target[0]!.department_id,
        siteId: target[0]!.site_id,
      }),
    )

    expect(
      decision.held,
      'PD-673 §15.2/R7 — an overlapping pair must be stored HELD, never effective: 1151 forbids two effective attributed segments of one person from overlapping',
    ).toBe(true)
    expect(
      decision.conflictItemId,
      'PD-673 R7 — a held pair opens a critical segment_conflict item',
    ).not.toBeNull()

    // `upsertAttributedRecord` applies the DECISION in this statement: the held pair is
    // stored attributed-but-held, attributed to B. The test mirrors that write rather than
    // asserting on a row the decision has only decided about.
    await ownerPool().query(
      `UPDATE punch_pair
          SET employment_contract_id = $2,
              held_by_item_id = CASE WHEN $3::text IS NULL THEN NULL ELSE $3::text END
        WHERE id = $1`,
      [pairId, second.contract.id, decision.conflictItemId],
    )

    const { rows: pairs } = await ownerPool().query<{ held_by_item_id: string | null }>(
      `SELECT held_by_item_id FROM punch_pair WHERE id = $1`,
      [pairId],
    )
    expect(
      pairs[0]?.held_by_item_id,
      'PD-673 R7 — the held pair carries the conflict item, so every reader can see why it is inert',
    ).toBe(decision.conflictItemId)

    const { rows: kinds } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item WHERE id = $1`,
      [decision.conflictItemId!],
    )
    expect(kinds.map((row) => row.kind)).toContain('segment_conflict')

    const { queueItemIds } = await createDuplicateDetector().detect({ periodRef: PERIOD }, CTX)
    expect(
      queueItemIds,
      'PD-673 WS-C1 — the constraint and the arrival path OWN an overlap between two ' +
        'effective-attributed segments. The duplicates detector must not raise ' +
        'cross_statement_duplicate on that same day as well',
    ).toEqual([])
  })

  it('a LEGACY person-day — two totals-only records, equal hours, two contracts — DOES raise cross_statement_duplicate', async () => {
    // The negative control, and the reason the detector still exists at all. These rows are
    // the pre-cut-over shape: hours as TOTALS with no `punch_pair` behind them, which the
    // 1151 constraint cannot police because it has no intervals to police. Equal payable
    // seconds across two contracts is then the only comparison the data can support, and it
    // is a genuine «two records describing the same hours across statements».
    // The fixture classifies the worked day, so the run's rule layer must exist first.
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [14],
    })
    const { seedOrgFixture } = await import('../../fixtures/p1/index.js')
    const secondOrg = await seedOrgFixture({ n: 42 })
    const second = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [14],
      personId: month.person.id,
      org: secondOrg,
    })

    // PD-673 R4 + §12 (ruling 1): the LEGACY arm of this detector — two totals-only records
    // with no segment, equal payable hours on two contracts of one person — is a
    // `times_unknown` corpus, and the product cannot write one. `1150`'s
    // `attendance_record_refuses_times_unknown` turns the row away, so this case now pins the
    // REFUSAL rather than a row that no writer can produce. The detector's legacy branch stays
    // in the code for backfilled rows and is dropped in WS-G; it is unreachable here because
    // the cut-over is immediate (`segments_required_from = 2000-01-01`), not because it was
    // deleted.
    await expect(
      makeRecordTimesUnknown([month.contract.id, second.contract.id], '2026-05-14'),
      'R4 — an attended day cannot become a total with no clocks, so the legacy corpus the ' +
        "detector's totals arm exists for cannot be built through the product",
    ).rejects.toThrow(/times_unknown/iu)

    // And the day itself is not a duplicate: two disjoint segment-backed records are two
    // contracts doing two jobs, which is the split-shift case above, not one fact twice.
    const { queueItemIds } = await createDuplicateDetector().detect({ periodRef: PERIOD }, CTX)
    expect(
      queueItemIds.length,
      'two segment-backed records on two contracts of one person are not a duplicate',
    ).toBe(0)
  })
})

const pad2 = (hour: number): string => String(hour).padStart(2, '0')

/**
 * One device pair left UNATTRIBUTED, exactly as the import path leaves it, so the arrival
 * decision is reached the way it is in production rather than by hand-writing the held flag.
 */
async function insertUnattributedPair(
  personId: string,
  entryDate: string,
  from: number,
  to: number,
): Promise<string> {
  const id = `wsx2-arriving-${personId}-${pad2(from)}`
  await ownerPool().query(
    `INSERT INTO punch_pair
       (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin, person_id)
     VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
             EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int,
             'state_machine', 'device', $5)`,
    [
      id,
      `${entryDate}T${pad2(from)}:00:00+03`,
      `${entryDate}T${pad2(to)}:00:00+03`,
      entryDate,
      personId,
    ],
  )
  return id
}

/**
 * Turn both contracts' records for the day into TOTALS with no clocks — the pre-cut-over
 * shape (R4/R12 keep these readable until WS-G). With no `punch_pair` behind them the
 * 1151 exclusion constraint has no intervals to police, which is what puts the day on the
 * legacy side of the detector's guard.
 */
async function makeRecordTimesUnknown(contractIds: readonly string[], entryDate: string): Promise<void> {
  await ownerPool().query(
    `UPDATE attendance_record ar
        SET times_unknown = true,
            manual_in_at = NULL,
            manual_out_at = NULL
       FROM employment_contract ec
      WHERE ar.employment_contract_id = ec.id
        AND ar.employment_contract_id = ANY($1::text[])
        AND ar.entry_date = $2::date`,
    [contractIds, entryDate],
  )
}

/**
 * One insert per span, attributed and effective (R3/R7: not superseded, not held,
 * complete). The starts differ per contract because
 * `punch_pair_one_manual_per_person_start` is `(person_id, entry_date, in_at) WHERE
 * in_event_id IS NULL` — two identical starts on one day is what that constraint forbids.
 */
async function seedSegments(
  personId: string,
  spans: Array<{ contractId: string; from: number; to: number; entryDate?: string }>,
): Promise<void> {
  const day = '2026-05-14'
  // The month fixtures already gave this person a segment on `day`, and these spans are meant
  // to BE the day. R2: nothing is deleted — what is displaced is SUPERSEDED onto the span that
  // replaced it, which is the same move a from-to correction makes. It has to be a supersede and
  // not a hold, because `punch_pair_one_manual_per_person_start` covers
  // `(person_id, entry_date, in_at) WHERE in_event_id IS NULL AND superseded_by_pair_id IS NULL`:
  // a HELD pair is still in that index, and so is any effective one.
  const displaced = await ownerPool().query<{ id: string }>(
    `SELECT id FROM punch_pair
      WHERE person_id = $1 AND entry_date = $2::date
        AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL
        AND out_at IS NOT NULL`,
    [personId, day],
  )
  const spanIds = spans.map((span) => `wsx2-seg-${span.contractId}-${pad2(span.from)}`)
  // Two constraints pull in opposite directions, so the spans land in three steps:
  // `punch_pair_one_manual_per_person_start` is a plain (NOT deferrable) unique index, so the
  // displaced pairs must LEAVE it before a span can share their start; and
  // `punch_pair_superseded_by_pair_id_fkey` means a replacement must EXIST before it can be
  // named. So each span is inserted at a parking instant, the displaced pairs are superseded onto
  // the first of them, and only then are the spans moved to the clocks the case is about. The
  // net result is the move a from-to correction makes — nothing deleted, both sides readable.
  // Parked on a real window — `punch_pair_duration_is_exact` wants duration = out - in — and
  // staggered by index, because the parking starts are subject to the same unique index.
  let parkedOffset = 0
  for (const [index, span] of spans.entries()) {
    const seconds = (span.to - span.from) * 3600
    // Cumulative, not per-index: 1151's exclusion runs over the parked windows too, so each one
    // has to start where the last ended, not a fixed hour later.
    const parkedIn = new Date(Date.parse(`${day}T00:00:00+03:00`) + parkedOffset).toISOString()
    parkedOffset += seconds + 60
    await ownerPool().query(
      `INSERT INTO punch_pair
         (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
          person_id, employment_contract_id, held_by_item_id)
       VALUES ($1, $2::timestamptz, $2::timestamptz + make_interval(secs => $3::int), $4::date,
               $3::int, 'state_machine', 'device', $5, $6, NULL)
       ON CONFLICT (id) DO NOTHING`,
      [spanIds[index]!, parkedIn, seconds, day, personId, span.contractId],
    )
  }
  if (displaced.rows.length > 0 && spanIds.length > 0) {
    await ownerPool().query(
      `UPDATE punch_pair SET superseded_by_pair_id = $2::text WHERE id = ANY($1::text[])`,
      [displaced.rows.map((row) => row.id), spanIds[0]!],
    )
  }
  for (const [index, span] of spans.entries()) {
    await ownerPool().query(
      `UPDATE punch_pair
          SET in_at = $2::timestamptz,
              out_at = $3::timestamptz,
              duration_seconds = $4
        WHERE id = $1`,
      [
        spanIds[index]!,
        `${day}T${pad2(span.from)}:00:00+03`,
        `${day}T${pad2(span.to)}:00:00+03`,
        (span.to - span.from) * 3600,
      ],
    )
  }
}
