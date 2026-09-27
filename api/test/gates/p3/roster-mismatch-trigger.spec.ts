import { SCOPE_LEVELS, type MismatchResponse, type ReviewQueueListResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { templateId } from '../../../db/seed/templates.js'
import { createRuleSetService } from '../../../src/kernel/rules/index.js'
import {
  detectRosterMismatchesForPeriods,
  finishedPeriods,
  scheduleRosterMismatchDetectionAfterImport,
  sweepRosterMismatches,
  whenRosterMismatchDetectionIdle,
} from '../../../src/operations/attendance/index.js'
import { target, type RuleSpec } from '../../fixtures/p0/index.js'
import {
  PERIOD,
  seedAttendanceRuleLayer,
  seedComparisonWorld,
  supersedeActiveSystemRuleSetFixture,
  type ComparisonWorld,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-546 — the §2.13 detector's production callers and its rule-resolved band.
 *
 * The comparison world (`fixtures/p3/comparison.ts`) has four contract-months beyond the
 * default 24 h band — P1, P2, P6 in department A and P3 in department B — and two controls.
 * The cases below pin, in order:
 *   1. the band is `grace_policy.roster_mismatch_tolerance_hours`, resolved per contract: a
 *      department-A rule at 744 h leaves only P3 to raise, and T-13's rows echo each band;
 *   2. only FINISHED months are detected — a mid-month run would flag every contract;
 *   3. a resolved contract-month is not raised again for the same numbers, and is raised again
 *      once its actual hours move;
 *   4. the post-import hook and the sweep reach the detector (they were never called before).
 */
/** The world's month (`PERIOD`, July 2026): its last day, and the first day it is finished. */
const PERIOD_LAST_DAY = lastDayOf(PERIOD)
const PERIOD_FINISHED_ON = firstDayAfter(PERIOD)
/** A date in the month after `PERIOD`, whose most recent finished month is `PERIOD`. */
const MID_NEXT_MONTH = `${firstDayAfter(PERIOD).slice(0, 7)}-15`
const DEFAULT_BAND_SECONDS = 24 * 3600
const WIDE_BAND_HOURS = 744

describe('roster-mismatch detector triggers — PD-546', () => {
  let app: TestApp
  let world: ComparisonWorld
  let legalEntityId: string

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
  })

  async function openItems(): Promise<ReviewQueueListResponse['rows']> {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/review-queue?kind=roster_mismatch')
    expect(response.status, response.text).toBe(200)
    return (response.body as ReviewQueueListResponse).rows.filter((row) => row.status !== 'resolved')
  }

  it('resolves the band per contract through grace_policy: a department-A rule at 744 h leaves only P3, and T-13 echoes each row\'s band', async () => {
    const incumbentId = (
      await ownerPool().query<{ id: string }>(`SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`)
    ).rows[0]?.id
    expect(incumbentId, 'seedAttendanceRuleLayer() activated a system set').toBeTruthy()
    const incumbent = await createRuleSetService().get(incumbentId!)
    const rules: RuleSpec[] = incumbent.rules.map((rule) => ({
      kind: rule.kind,
      targeting: rule.targeting,
      priority: rule.priority,
      scopeLevel: rule.scopeLevel,
      templateId: rule.templateId,
      parameters: rule.parameters,
    }))
    const shipped = incumbent.rules.find((rule) => rule.kind === 'grace_policy')
    rules.push({
      kind: 'grace_policy',
      targeting: target('department', 'eq', world.departmentA),
      priority: 0,
      scopeLevel: SCOPE_LEVELS.department,
      templateId: templateId('grace_policy'),
      parameters: { ...shipped?.parameters, roster_mismatch_tolerance_hours: WIDE_BAND_HOURS },
    })
    await supersedeActiveSystemRuleSetFixture(rules)

    const raised = await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    expect(raised).toBe(1)
    const items = await openItems()
    expect(contractsOf(items)).toEqual([world.p3.id])
    expect((items[0]!.evidence as { tolerance_seconds: number }).tolerance_seconds).toBe(DEFAULT_BAND_SECONDS)

    const { agent } = await app.asStaff()
    const response = await agent.get(`/api/attendance/mismatch?period=${PERIOD}`)
    expect(response.status, response.text).toBe(200)
    const body = response.body as MismatchResponse
    expect(body.tolerance).toBeNull()
    const bandOf = (id: string) => body.rows.find((row) => row.employment_contract_id === id)?.tolerance.seconds
    expect(bandOf(world.p1.id), 'department A resolves the department rule').toBe(WIDE_BAND_HOURS * 3600)
    expect(bandOf(world.p3.id), 'department B keeps the entity default').toBe(DEFAULT_BAND_SECONDS)
    expect(body.rows.filter((row) => row.beyond_tolerance).map((row) => row.employment_contract_id)).toEqual([world.p3.id])
  })

  it('detects finished months only: nothing on the month\'s last day, the four findings the day after', async () => {
    expect(finishedPeriods([PERIOD, PERIOD], PERIOD_LAST_DAY)).toEqual([])
    expect(finishedPeriods([PERIOD], PERIOD_FINISHED_ON)).toEqual([PERIOD])

    expect(await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_LAST_DAY)).toBe(0)
    expect(await openItems()).toHaveLength(0)

    expect(await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)).toBe(4)
    expect(contractsOf(await openItems())).toEqual([world.p1.id, world.p2.id, world.p3.id, world.p6.id].toSorted())
  })

  it('never re-raises a contract-month resolved with the same numbers, and raises it again once its actual hours move', async () => {
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    const p3Item = (await openItems()).find(
      (row) => (row.subject_ref as { employment_contract_id: string }).employment_contract_id === world.p3.id,
    )
    expect(p3Item).toBeTruthy()
    const { agent } = await app.asStaff()
    const resolved = await agent.post(`/api/review-queue/${p3Item!.id}/resolve`).send({ resolution_kind: 'acknowledged' })
    expect(resolved.status, resolved.text).toBe(201)

    expect(await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON), 'same numbers: nothing new').toBe(0)
    expect(contractsOf(await openItems())).not.toContain(world.p3.id)

    // One of P3's days loses an hour: the reviewed numbers no longer describe the month.
    const record = (
      await ownerPool().query<{ id: string; payable_seconds: number }>(
        `SELECT id, payable_seconds FROM attendance_record
          WHERE employment_contract_id = $1 AND payable_seconds > 3600
          ORDER BY entry_date LIMIT 1`,
        [world.p3.id],
      )
    ).rows[0]
    expect(record, 'P3 has a recorded day').toBeTruthy()
    await setPayableSeconds(record!.id, record!.payable_seconds - 3600)

    expect(await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON), 'moved numbers: a new finding').toBe(1)
    expect(contractsOf(await openItems())).toContain(world.p3.id)
  })

  it('the post-import hook runs the detector for the finished months its records fall in, off the request', async () => {
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM attendance_record WHERE legal_entity_id = $1 AND to_char(entry_date, 'YYYY-MM') = $2`,
      [legalEntityId, PERIOD],
    )
    expect(rows.length).toBeGreaterThan(0)

    const previous = process.env.ROSTER_MISMATCH_AUTO_DETECT_DISABLED
    process.env.ROSTER_MISMATCH_AUTO_DETECT_DISABLED = '0'
    try {
      scheduleRosterMismatchDetectionAfterImport(
        rows.map((row) => row.id),
        legalEntityId,
      )
      await whenRosterMismatchDetectionIdle()
    } finally {
      process.env.ROSTER_MISMATCH_AUTO_DETECT_DISABLED = previous
    }
    // `PERIOD` is finished on the real clock this suite runs on.
    expect(contractsOf(await openItems())).toEqual([world.p1.id, world.p2.id, world.p3.id, world.p6.id].toSorted())
  })

  it('the sweep detects every entity\'s most recent finished month, and a rerun raises nothing', async () => {
    expect(await sweepRosterMismatches(MID_NEXT_MONTH)).toBe(4)
    expect(await sweepRosterMismatches(MID_NEXT_MONTH)).toBe(0)
    expect(await sweepRosterMismatches(PERIOD_LAST_DAY), 'inside PERIOD the last finished month is the one before: no records').toBe(0)
    expect(await openItems()).toHaveLength(4)
  })
})

function contractsOf(rows: ReviewQueueListResponse['rows']): string[] {
  return rows.map((row) => (row.subject_ref as { employment_contract_id: string }).employment_contract_id).toSorted()
}

function lastDayOf(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

function firstDayAfter(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
}

/** `fixtures/p7/engine-world.ts`'s helper, inlined: 0301's trigger refuses a direct
 *  `payable_seconds` write outside the recompute flag. */
async function setPayableSeconds(recordId: string, seconds: number): Promise<void> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
    await client.query('UPDATE attendance_record SET payable_seconds = $2 WHERE id = $1', [recordId, seconds])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
