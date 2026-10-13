import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import {
  detectRosterMismatchesForPeriods,
  recheckQueueItems,
  sweepRosterMismatches,
} from '../../../src/operations/attendance/index.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { seedContractFixture, type ContractFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { PERIOD, seedAttendanceRuleLayer, seedComparisonWorld, type ComparisonWorld } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * G-59 (Cementra Other July 2026, run-01 attempt 2) — a `roster_mismatch` item whose contract
 * is no longer employed in the item's month.
 *
 * The run created its contracts open-ended (the workbook gives no end date, and none is
 * invented), so the boot sweep at 07:38 on 13 Oct raised a September item for each: rostered
 * 208 h, no September punches. At 10:51 a work-code amendment effective 2 Jul ended every
 * contract and created a successor; at 10:54 the next sweep raised the successors' September
 * items. The predecessors' 19 items stayed open for good: their contract-month left the
 * measured population, and «a missing measurement is not a settled one» kept them open while
 * they still named 208 h of roster the ended contracts no longer have.
 *
 * Pinned here, on the comparison world's month (`PERIOD`) plus two rostered contracts with
 * no attendance (the September shape):
 *   1. the predecessor's item closes as `condition_cleared` once its contract has no day in
 *      the month and nothing is recorded on it there — and the successor's item, a live
 *      open-ended contract with no attendance, stays open (the valid warning, no end date
 *      inferred);
 *   2. an older month's orphan closes through the shared queue re-check, never in a frozen
 *      (proposed) month;
 *   3. a contract ended before the month that still holds attendance in it is NOT closed.
 */

const ACTOR_ID = 'G59QACTOR0000000000000000'

function actor(org: OrgFixture): ScopeContext {
  return {
    principal: { userAccountId: ACTOR_ID, realm: 'staff', roles: ['hr'], permissions: [...PERMISSIONS], legalEntityId: org.legalEntityId },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf: '2026-06-01',
  }
}

const PERIOD_FINISHED_ON = firstDayAfter(PERIOD)
/** Before `PERIOD`: an amendment from here leaves the predecessor no day in `PERIOD`. */
const AMEND_FROM = '2026-06-15'

type Item = { id: string; status: string; resolved_by: string | null; resolution_kind: string | null; resolution_note: string | null }

async function itemsOf(contractId: string): Promise<Item[]> {
  const { rows } = await ownerPool().query<Item>(
    `SELECT id, status, resolved_by, resolution_kind, resolution_note FROM review_queue_item
      WHERE kind = 'roster_mismatch' AND subject_ref->>'employment_contract_id' = $1 AND subject_ref->>'period' = $2
      ORDER BY detected_at, id`,
    [contractId, PERIOD],
  )
  return rows
}

describe('G-59 · roster_mismatch on a contract no longer employed in the month', () => {
  let app: TestApp
  let world: ComparisonWorld
  let legalEntityId: string
  let rostered: ContractFixture
  let openEnded: ContractFixture

  beforeAll(async () => {
    app = await createTestApp()
  })
  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
    world = await seedComparisonWorld()
    legalEntityId = world.org.legalEntityId
    // Two open-ended contracts rostered for the month with no attendance in it.
    rostered = await seedContractFixture({ n: 7, siteId: world.org.siteId, departmentId: world.departmentA })
    openEnded = await seedContractFixture({ n: 8, siteId: world.org.siteId, departmentId: world.departmentA })
    await seedRosterCoverFixture({ contractIds: [rostered.id, openEnded.id], period: PERIOD, hours: 8, restWeekdays: [5] })
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ($1, 'staff', 'g59q-actor', 'g59q-actor', 'active', 'g59q') ON CONFLICT DO NOTHING`,
      [ACTOR_ID],
    )
  })

  async function amendAway(contract: ContractFixture): Promise<string> {
    const { successor } = await createContractService().amend(
      contract.id,
      { effective_from: AMEND_FROM, changes: { device_work_code: 'G59-P' }, reason: 'G-59 witness (WC-API shape)' },
      actor(world.org),
    )
    return successor.id
  }

  it('closes the ended predecessor’s item, keeps the open-ended contracts’ warnings open', async () => {
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    expect((await itemsOf(rostered.id)).map((item) => item.status)).toEqual(['open'])
    expect((await itemsOf(openEnded.id)).map((item) => item.status)).toEqual(['open'])

    const successorId = await amendAway(rostered)
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)

    const [closed] = await itemsOf(rostered.id)
    expect(closed).toMatchObject({ status: 'resolved', resolved_by: 'system', resolution_kind: 'condition_cleared' })
    expect(closed!.resolution_note).toMatch(/^أُغلق تلقائياً — العقد غير سارٍ في /)
    expect(closed!.resolution_note).toContain(`حتى ${AMEND_FROM}`)
    // The successor is rostered for the month with nothing recorded: a valid warning.
    expect((await itemsOf(successorId)).map((item) => item.status)).toEqual(['open'])
    // An open-ended contract is live: no end date is inferred, its warning stays.
    expect((await itemsOf(openEnded.id)).map((item) => item.status)).toEqual(['open'])
  })

  it('closes an older month’s orphan through the shared queue re-check, never while the month is proposed', async () => {
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    await amendAway(rostered)
    // Two months on, the detector sweep no longer visits PERIOD.
    const twoMonthsOn = `${firstDayAfter(firstDayAfter(PERIOD).slice(0, 7)).slice(0, 7)}-15`
    await sweepRosterMismatches(twoMonthsOn)
    expect((await itemsOf(rostered.id))[0]).toMatchObject({ status: 'open' })

    await ownerPool().query(
      `INSERT INTO accounting_period (id, department_id, year_month, status, proposed_at)
       VALUES ('APER-G59-FROZEN', $1, $2, 'proposed', now())`,
      [world.departmentA, PERIOD],
    )
    await recheckQueueItems({ kinds: ['roster_mismatch'], legalEntityId })
    expect((await itemsOf(rostered.id))[0]).toMatchObject({ status: 'open' })

    await ownerPool().query(`UPDATE accounting_period SET status = 'open', proposed_at = NULL WHERE id = 'APER-G59-FROZEN'`)
    await recheckQueueItems({ kinds: ['roster_mismatch'], legalEntityId })
    expect((await itemsOf(rostered.id))[0]).toMatchObject({ status: 'resolved', resolution_kind: 'condition_cleared' })
    expect((await itemsOf(openEnded.id))[0]).toMatchObject({ status: 'open' })
  })

  it('keeps the item open when the ended contract still has attendance in the month', async () => {
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    const before = await itemsOf(world.p2.id)
    expect(before.map((item) => item.status), 'P2 is a recorded month beyond its band').toEqual(['open'])
    // P2's dates move out of the month while its records stay: not an empty month.
    await ownerPool().query(`UPDATE employment_contract SET effective_to = $2 WHERE id = $1`, [world.p2.id, AMEND_FROM])
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    expect((await itemsOf(world.p2.id)).map((item) => item.status)).toEqual(['open'])
  })
})

function firstDayAfter(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
}
