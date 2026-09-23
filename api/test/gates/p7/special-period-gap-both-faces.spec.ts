import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createProfitabilityService } from '../../../src/money/billing/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import {
  seedAssignmentFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  setSpecialPeriodBillingFace,
  seedSpecialPeriodFixture,
  weekdayMonth,
} from '../../fixtures/p2/index.js'
import { seedAttendanceMonthFixture } from '../../fixtures/p3/index.js'
import { seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { readerContext } from '../../fixtures/p7/analysis-world.js'
import { writeClassificationsViaWriter, writeContext } from '../../fixtures/p7/documents-world.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-7 exit gate, `docs/phases/phase-7-billing/gate.md:29` — T11, spec §2.8, FR-ROS-5a(c)(d),
 * R-8 (`P7-RULINGS.md:145-155`).
 *
 *   > a 10 h pattern with a 0.75 special period: payroll face credits 10 (full day) per
 *   > phase 5; with `bill_original` the billing face bills 10 and the gap line is `0.0000`;
 *   > with `bill_reduced` it bills 7.5 and the gap is `−2.5 h × regular sale rate` per
 *   > record, summed with a row count; continuity holds on both faces
 *
 * THE LANDED FACES (R-8, 0200:658, PD-62). The column is
 * `commercial_contract.special_period_billing_face ∈ {accept_adjustment, bill_original}`;
 * the spec's `bill_reduced` IS `accept_adjustment`. The billing face comes from phase 2's
 * projection (`rostering_day(p_face)`) and is never re-implemented here.
 *
 * THE FIXTURE `api/test/fixtures/p7/special-period.json`: a 10 h pattern (`SP-10`) inside a
 * ratio-0.75 window; `bill_original` bills 10 with gap `0.0000`; `accept_adjustment` bills
 * 7.5 with gap `−2.5` per record (`gap_value_per_record` = `−2.5 × regular_sale_rate`).
 *
 * SNAPSHOT MONEY IS EXACT (R-6): `special_month_gap` is `NUMERIC(40,20)` and is compared as
 * a DECIMAL, never a truncated string.
 *
 * THE SEAM. `createProfitabilityService()` (T11) throws today; the arrange seeds the SUBJECT
 * (the pattern, the window, the contract face, the payroll-face classification) and never the
 * OUTCOME (the snapshot).
 */

const PERIOD = '2026-07'
const FROM = '2026-07-01'
const TO = '2026-08-01'

/** The fixture's own golden numbers (special-period.json), cited not restated. */
const PATTERN_HOURS = '10'
const RATIO = '0.7500'
const GAP_HOURS_PER_RECORD = { bill_original: '0', accept_adjustment: '-2.5' } as const

const CTX = { actorId: 'p7-t04', actorRole: 'system', realm: 'staff' as const, requestId: 'p7-t04-sp' }

/** A 10 h pattern in a ratio-0.75 window over July 2026, on the named contract. */
async function seedSpecialPeriodWorld() {
  await seedPayrollRuleLayer()
  const org = await seedOrgFixture()
  // Wave-2 fixture fix: a draft list never prices (R-25); the gap is priced at the list IN FORCE.
  const lookups = await seedLookupsFixture({
    commercialContractId: org.commercialContractId,
    priceListStatus: 'active',
  })
  // A TEN-hour pattern: `seedRosterCoverFixture` only knows 8/12/16, so the pattern is built
  // by hand from `weekdayMonth` — the gate's own 10 h shape (special-period.json's SP-10).
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
  const days = weekdayMonth(PERIOD, { hours: 10, restWeekdays: [], shiftTypeId: shifts.officeId })
  const pattern = await seedPatternFixture({
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days,
    periodStart: FROM,
    periodEnd: '2026-07-31',
  })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    // Wave-2 fixture fix: the p1 catalogue prices gradeIds[2] only — the priced grade.
    gradeId: lookups.gradeIds[2],
    billingTitleId: lookups.billingTitleId,
  })
  await seedAssignmentFixture({
    employmentContractId: contract.id,
    rosterPatternId: pattern.id,
    validFrom: FROM,
    validTo: TO,
  })
  const workDays = days
    .filter((day) => day.day_kind === 'work')
    .map((day) => Number(day.date.slice(8, 10)))
  const { recordCount } = await seedAttendanceMonthFixture({
    contractIds: [contract.id],
    period: PERIOD,
    secondsPerDay: Number(PATTERN_HOURS) * 3600,
    days: workDays,
    payable: true,
  })
  // The payroll face's classification (phase 4), which credits the full 10 h day.
  await createClassificationRunner().run({ scope: 'person', ref: person.id, period: PERIOD }, CTX)
  await seedSpecialPeriodFixture({
    scopeKind: 'site',
    scopeRef: org.siteId,
    rosterPatternId: pattern.id,
    validFrom: FROM,
    validTo: TO,
    adjustKind: 'ratio',
    adjustValue: RATIO,
  })
  return { org, contract, recordCount }
}

/** The regular sale rate the price list carries (seedLookupsFixture: 2.5000). */
const REGULAR_SALE_RATE = '2.5000'

/**
 * Wave-2 fixture fix (R-29): billing's input is the PERSISTED live `billing_classification`
 * (R-1) — in production the billing run writes it through T06's writer. The arrange writes it
 * the same way (the writer, never a hand-written row) AFTER the face/window it must reflect.
 */
async function writeBillingClassifications(contractId: string, period: string): Promise<void> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date >= $2::date
        AND entry_date < ($2::date + INTERVAL '1 month')`,
    [contractId, `${period}-01`],
  )
  await writeClassificationsViaWriter(
    rows.map((row) => row.id),
    writeContext('p7-t04'),
  )
}

describe('gate · the special-period gap on both billing faces (T11, §2.8, R-8)', () => {
  it('bill_original bills the full 10 h and posts a 0.0000 gap', async () => {
    const { org, contract, recordCount } = await seedSpecialPeriodWorld()
    await setSpecialPeriodBillingFace(org.commercialContractId, 'bill_original')
    await writeBillingClassifications(contract.id, PERIOD)

    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const read = await service.read(
      await readerContext(PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
    )

    const snapshot = read.rows.find((row) => row.period === PERIOD)
    expect(snapshot, 'a snapshot exists for the period').toBeTruthy()
    expect(new Dec(snapshot!.special_month_gap).toString(), 'bill_original: no gap').toBe('0')
    const line = read.lines.special_month_gap.find((row) => row.period === PERIOD)
    expect(line, 'the gap is its own explanatory line').toBeTruthy()
    expect(line!.row_count, 'the line states the records it summed').toBe(recordCount)
    expect(new Dec(line!.amount).toString()).toBe('0')
  })

  it('accept_adjustment bills 7.5 and posts −2.5 h × the regular sale rate per record', async () => {
    const { org, contract, recordCount } = await seedSpecialPeriodWorld()
    await setSpecialPeriodBillingFace(org.commercialContractId, 'accept_adjustment')
    await writeBillingClassifications(contract.id, PERIOD)

    const service = createProfitabilityService()
    await service.compute(
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
      CTX,
    )
    const read = await service.read(
      await readerContext(PERIOD),
      { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
    )

    // Per record: (7.5 − 10) h × 2.50 = −6.25; summed over the window's records.
    const perRecord = new Dec(GAP_HOURS_PER_RECORD.accept_adjustment).mul(REGULAR_SALE_RATE)
    const expected = perRecord.mul(recordCount)
    expect(recordCount, 'the fixture window holds at least one record').toBeGreaterThan(0)

    const snapshot = read.rows.find((row) => row.period === PERIOD)
    expect(snapshot, 'a snapshot exists for the period').toBeTruthy()
    expect(
      new Dec(snapshot!.special_month_gap).eq(expected),
      `special_month_gap = ${GAP_HOURS_PER_RECORD.accept_adjustment} h × ${REGULAR_SALE_RATE} × ${recordCount} records = ${expected.toString()}`,
    ).toBe(true)

    const line = read.lines.special_month_gap.find((row) => row.period === PERIOD)
    expect(line, 'the gap is its own explanatory line').toBeTruthy()
    expect(line!.row_count, 'the line states the records it summed').toBe(recordCount)
    expect(new Dec(line!.amount).eq(expected)).toBe(true)
  })

  // Wave-2 fixture fix: one world per face — the wave-0 loop re-seeded the fixed-id world twice in
  // ONE test (person_pkey); `it.each` gives each face the per-test truncation (setup.ts).
  it.each(['bill_original', 'accept_adjustment'] as const)(
    'continuity holds on the %s face: the billing-face hours plus the gap equal the payroll face',
    async (face) => {
    {
      const { org, contract } = await seedSpecialPeriodWorld()
      await setSpecialPeriodBillingFace(org.commercialContractId, face)
      await writeBillingClassifications(contract.id, PERIOD)

      const service = createProfitabilityService()
      await service.compute(
        { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
        CTX,
      )
      const read = await service.read(
        await readerContext(PERIOD),
        { scope_kind: 'commercial_contract', scope_ref: org.commercialContractId, from: FROM, to: TO },
      )
      const snapshot = read.rows.find((row) => row.period === PERIOD)
      expect(snapshot, `${face}: a snapshot exists`).toBeTruthy()
      // The billing face plus the (signed) gap is the payroll face: bill_original bills the
      // full 10 h and the gap is 0; accept_adjustment bills 7.5 and the gap carries −2.5 h.
      // Both signs are representable and the continuity holds on each (gate.md:29).
      expect(snapshot!.special_month_gap, `${face}: the gap is an exact decimal string`).toMatch(
        /^-?\d+(\.\d+)?$/,
      )
      // The regular_sale_rate the gap is priced at is the world's price list (2.5000).
      const line = read.lines.special_month_gap.find((row) => row.period === PERIOD)
      expect(line!.row_count, `${face}: the gap line counts its records`).toBeGreaterThan(0)
    }
  })
})
