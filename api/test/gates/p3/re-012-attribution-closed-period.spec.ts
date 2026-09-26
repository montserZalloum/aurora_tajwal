import { describe, expect, it } from 'vitest'
import { createAttributionService } from '../../../src/operations/attendance/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture, seedPunchPairFixture } from '../../fixtures/p3/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { ownerPool } from '../../setup.js'

/**
 * RE-012/PD-565 — the per-pair backstop `attributeAndPay` relies on: `attribution.service.ts`'s
 * `attribute()` never reaches `upsertAttributedRecord` for a pair whose resolved contract's
 * DEPARTMENT has an already-`closed` `accounting_period` covering the pair's `entry_date`. This
 * is the SAME chain `attribution-chain.spec.ts`'s STEP 3 world builds (sole active contract, no
 * roster at all — elimination is the only step that can answer), closed instead of open, so the
 * only variable between a GREEN `attributed` outcome and this file's `period_closed` one is the
 * `accounting_period.status` this file sets.
 *
 * `attributeAndPay()` (`import.service.ts`) is the ONE call site every import path shares — a
 * fresh upload's own loop, `rerun()`'s step 5, and `reprocessBadge()`'s (PD-526/E-4) — so this
 * one guard, proven here at the chain's own unit level, is what protects all three.
 */

const ENTRY_DATE = `${P5_PERIOD_MAY}-12`
const IN_TIME = '07:00'
const OUT_TIME = '15:00'

async function seedClosedMonthPair() {
  const org = await seedOrgFixture()
  const worker = await seedPersonFixture({ n: 1, nameAr: 'عامل شهر مقفل' })
  const contract = await seedContractFixture({
    n: 1,
    personId: worker.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedAccountingPeriodFixture({
    departmentId: org.openDepartmentId,
    yearMonth: P5_PERIOD_MAY,
    status: 'closed',
  })

  const batch = await seedImportBatchFixture({ siteId: org.siteId })
  const inAt = ammanInstant(ENTRY_DATE, IN_TIME)
  const outAt = ammanInstant(ENTRY_DATE, OUT_TIME)
  const { events } = await seedPunchEventsFixture(
    batch.id,
    [
      {
        deviceSerial: 'RE012-DEV',
        rawBadge: 'RE012-BADGE',
        punchedAt: inAt,
        punchState: 'check_in',
        entryDateProvisional: ENTRY_DATE,
        personId: worker.id,
        resolutionStatus: 'resolved',
      },
      {
        deviceSerial: 'RE012-DEV',
        rawBadge: 'RE012-BADGE',
        punchedAt: outAt,
        punchState: 'check_out',
        entryDateProvisional: ENTRY_DATE,
        personId: worker.id,
        resolutionStatus: 'resolved',
      },
    ],
    { deviceSiteId: org.siteId },
  )
  const [inPunch, outPunch] = events
  if (!inPunch || !outPunch) throw new Error('seedClosedMonthPair: both punches must come back')

  const pair = await seedPunchPairFixture({
    inEventId: inPunch.id,
    inEventPunchedAt: inPunch.punchedAt,
    outEventId: outPunch.id,
    outEventPunchedAt: outPunch.punchedAt,
    inAt,
    outAt,
    entryDate: ENTRY_DATE,
    personId: worker.id,
    importBatchId: batch.id,
  })

  return { personId: worker.id, contractId: contract.id, departmentId: contract.departmentId, pairId: pair.id }
}

async function attendanceRecordCountFor(contractId: string, entryDate: string): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [contractId, entryDate],
  )
  return Number(rows[0]?.n ?? 0)
}

async function pairContractId(pairId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ employment_contract_id: string | null }>(
    `SELECT employment_contract_id FROM punch_pair WHERE id = $1`,
    [pairId],
  )
  return rows[0]?.employment_contract_id ?? null
}

describe('AttributionService.attribute() refuses a closed month (RE-012/PD-565)', () => {
  it('resolves the contract (elimination — the sole_active_contract step) but writes NOTHING: no attendance_record, no punch_pair.employment_contract_id, no device_seconds', async () => {
    const world = await seedClosedMonthPair()

    const outcome = await createAttributionService().attribute(world.pairId)

    expect(outcome.outcome).toBe('period_closed')
    if (outcome.outcome !== 'period_closed') throw new Error('expected a period_closed outcome')
    expect(outcome.employment_contract_id).toBe(world.contractId)
    expect(outcome.entry_date).toBe(ENTRY_DATE)
    expect(outcome.department_id).toBe(world.departmentId)
    expect(outcome.year_month).toBe(P5_PERIOD_MAY)

    expect(
      await attendanceRecordCountFor(world.contractId, ENTRY_DATE),
      'a closed month must stay byte-identical — no attendance_record was ever written for it',
    ).toBe(0)
    expect(
      await pairContractId(world.pairId),
      'upsertAttributedRecord (and its punch_pair UPDATE) never ran',
    ).toBeNull()
  })

  it('control: the SAME world with the month left open attributes normally', async () => {
    const org = await seedOrgFixture()
    const worker = await seedPersonFixture({ n: 2, nameAr: 'عامل شهر مفتوح' })
    const contract = await seedContractFixture({
      n: 2,
      personId: worker.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    // No accounting_period seeded at all — an absent period is not a closed one.
    const batch = await seedImportBatchFixture({ siteId: org.siteId })
    const inAt = ammanInstant(ENTRY_DATE, IN_TIME)
    const outAt = ammanInstant(ENTRY_DATE, OUT_TIME)
    const { events } = await seedPunchEventsFixture(
      batch.id,
      [
        {
          deviceSerial: 'RE012-OPEN-DEV',
          rawBadge: 'RE012-OPEN-BADGE',
          punchedAt: inAt,
          punchState: 'check_in',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
        {
          deviceSerial: 'RE012-OPEN-DEV',
          rawBadge: 'RE012-OPEN-BADGE',
          punchedAt: outAt,
          punchState: 'check_out',
          entryDateProvisional: ENTRY_DATE,
          personId: worker.id,
          resolutionStatus: 'resolved',
        },
      ],
      { deviceSiteId: org.siteId },
    )
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) throw new Error('control world: both punches must come back')
    const pair = await seedPunchPairFixture({
      inEventId: inPunch.id,
      inEventPunchedAt: inPunch.punchedAt,
      outEventId: outPunch.id,
      outEventPunchedAt: outPunch.punchedAt,
      inAt,
      outAt,
      entryDate: ENTRY_DATE,
      personId: worker.id,
      importBatchId: batch.id,
    })

    const outcome = await createAttributionService().attribute(pair.id)
    expect(outcome.outcome).toBe('attributed')
    if (outcome.outcome !== 'attributed') throw new Error('expected an attributed outcome')
    expect(outcome.employment_contract_id).toBe(contract.id)
    expect(await attendanceRecordCountFor(contract.id, ENTRY_DATE)).toBe(1)
  })
})
