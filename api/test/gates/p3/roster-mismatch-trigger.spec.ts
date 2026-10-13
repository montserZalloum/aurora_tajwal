import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { SCOPE_LEVELS, type MismatchResponse, type ReviewQueueListResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { templateId } from '../../../db/seed/templates.js'
import { createRuleSetService } from '../../../src/kernel/rules/index.js'
import {
  detectRosterMismatchesForPeriods,
  finishedPeriods,
  recheckQueueItems,
  scheduleRosterMismatchDetectionAfterImport,
  sweepRosterMismatches,
  whenRosterMismatchDetectionIdle,
} from '../../../src/operations/attendance/index.js'
import { previousPeriod } from '../../../src/operations/attendance/grid/roster-mismatch-trigger.js'
import { seedReasonCode, target, type RuleSpec } from '../../fixtures/p0/index.js'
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
 *   4. an open item whose month is measured back within its band is closed by the system
 *      (deferred included), re-raised if the month returns to the numbers nobody reviewed,
 *      and an older month's open item closes through the shared queue re-check (the detector
 *      sweep does not re-detect it), never while its month is proposed;
 *   5. the post-import hook and the sweep reach the detector (they were never called before).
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

  it.each(['detector', 'recheck'])('refreshes the same roster mismatch after correction through %s; resolved evidence stays history', async (path) => {
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    const [item] = await p3Items()
    const original = item!.evidence as { actual_seconds: number; roster_seconds: number }
    await shiftPayable(world.p3.id, -3600)
    await createClassificationRunner().run({ scope: 'contract', ref: world.p3.id, period: PERIOD }, { actorId: 'gx-queue', actorRole: 'system', realm: 'staff', requestId: 'gx-queue-roster' })
    if (path === 'detector') await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    else await recheckQueueItems({ kinds: ['roster_mismatch'], legalEntityId })
    const [after] = await p3Items()
    expect(after!.id).toBe(item!.id)
    expect(after!.status).toBe('open')
    expect(after!.evidence).toMatchObject({
      actual_seconds: original.actual_seconds - 3600,
      deviation_vs_roster: original.actual_seconds - 3600 - original.roster_seconds,
    })
    const { agent } = await app.asStaff()
    expect((await agent.post(`/api/review-queue/${item!.id}/resolve`).send({ resolution_kind: 'acknowledged' })).status).toBe(201)
    await shiftPayable(world.p3.id, -3600)
    await createClassificationRunner().run({ scope: 'contract', ref: world.p3.id, period: PERIOD }, { actorId: 'gx-queue', actorRole: 'system', realm: 'staff', requestId: 'gx-queue-roster' })
    if (path === 'detector') await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    else await recheckQueueItems({ kinds: ['roster_mismatch'], legalEntityId })
    expect((await p3Items()).find((row) => row.id === item!.id)!.evidence).toEqual(after!.evidence)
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

  async function activeSystemRules(): Promise<RuleSpec[]> {
    const incumbentId = (
      await ownerPool().query<{ id: string }>(`SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`)
    ).rows[0]?.id
    expect(incumbentId, 'seedAttendanceRuleLayer() activated a system set').toBeTruthy()
    const incumbent = await createRuleSetService().get(incumbentId!)
    return incumbent.rules.map((rule) => ({
      kind: rule.kind,
      targeting: rule.targeting,
      priority: rule.priority,
      scopeLevel: rule.scopeLevel,
      templateId: rule.templateId,
      parameters: rule.parameters,
    }))
  }

  /** Department B (P3's) gets a 744 h band: P3's month is measured within it. */
  function withWideBandForDepartmentB(rules: readonly RuleSpec[]): RuleSpec[] {
    const shipped = rules.find((rule) => rule.kind === 'grace_policy')
    return [
      ...rules,
      {
        kind: 'grace_policy',
        targeting: target('department', 'eq', world.departmentB),
        priority: 0,
        scopeLevel: SCOPE_LEVELS.department,
        templateId: templateId('grace_policy'),
        parameters: { ...shipped?.parameters, roster_mismatch_tolerance_hours: WIDE_BAND_HOURS },
      },
    ]
  }

  type StoredItem = {
    id: string
    status: string
    evidence: unknown
    resolved_by: string | null
    resolution_kind: string | null
    resolution_note: string | null
  }

  async function itemsOf(contractId: string): Promise<StoredItem[]> {
    const { rows } = await ownerPool().query<StoredItem>(
      `SELECT id, status, evidence, resolved_by, resolution_kind, resolution_note FROM review_queue_item
        WHERE kind = 'roster_mismatch' AND subject_ref->>'employment_contract_id' = $1
        ORDER BY detected_at, id`,
      [contractId],
    )
    return rows
  }

  const p3Items = () => itemsOf(world.p3.id)

  it('closes an open item once a correction brings its month within the band, audited as the system, and re-raises it when the month goes back to the numbers nobody reviewed', async () => {
    expect(await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)).toBe(4)
    const [raised] = await itemsOf(world.p1.id)
    // P1 equals its roster and is beyond the band against the client's declaration only.
    const evidence = raised!.evidence as { deviation_vs_roster: number; deviation_vs_declared: number }
    expect(Math.abs(evidence.deviation_vs_declared), 'P1 starts beyond the 24 h band').toBeGreaterThan(DEFAULT_BAND_SECONDS)

    // A correction halfway between the two leaves both deviations inside the band.
    const shift = -(evidence.deviation_vs_roster + evidence.deviation_vs_declared) / 2
    const original = await shiftPayable(world.p1.id, shift)
    expect(await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON), 'closing raises nothing').toBe(0)

    const [closed] = await itemsOf(world.p1.id)
    expect(closed).toMatchObject({ status: 'resolved', resolved_by: 'system', resolution_kind: 'condition_cleared' })
    expect(closed!.resolution_note).toMatch(/^أُغلق تلقائياً — زال عدم التطابق/)
    expect(closed!.resolution_note).toContain('ضمن السماحية 24 س')
    expect(contractsOf(await openItems()), 'the other three findings stay open').toEqual(
      [world.p2.id, world.p3.id, world.p6.id].toSorted(),
    )
    const audit = await ownerPool().query<{ actor_id: string; after: { status: string } }>(
      `SELECT actor_id, after FROM audit_event WHERE entity_type = 'review_queue_item' AND entity_id = $1`,
      [closed!.id],
    )
    expect(audit.rows.map((row) => [row.actor_id, row.after.status])).toEqual([['system', 'resolved']])

    // The correction is undone: P1 is back at exactly the numbers it was raised with. A system
    // closure was never a review, so they are a finding again.
    for (const [recordId, seconds] of original) await setPayableSeconds(recordId, seconds)
    expect(await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)).toBe(1)
    expect((await itemsOf(world.p1.id)).map((item) => item.status)).toEqual(['resolved', 'open'])
  })

  it('closes a deferred item too: deferring is about when someone looks, and the finding is gone', async () => {
    const defaults = await activeSystemRules()
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    const [item] = await p3Items()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'QDEFER' })
    await ownerPool().query(
      `UPDATE review_queue_item SET status = 'deferred', deferred_until = now() + interval '7 days',
              defer_reason_code_id = $2 WHERE id = $1`,
      [item!.id, reasonCodeId],
    )

    await supersedeActiveSystemRuleSetFixture(withWideBandForDepartmentB(defaults))
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    expect((await p3Items())[0]).toMatchObject({ status: 'resolved', resolved_by: 'system' })
  })

  it('an older month is not re-detected by the detector sweep; its settled item closes through the shared queue re-check, never in a proposed month', async () => {
    await detectRosterMismatchesForPeriods(legalEntityId, [PERIOD], PERIOD_FINISHED_ON)
    await supersedeActiveSystemRuleSetFixture(withWideBandForDepartmentB(await activeSystemRules()))

    // Two months on, the most recent finished month is no longer PERIOD: the detector sweep
    // neither raises nor closes there (re-detecting an old month would raise too).
    const twoMonthsOn = `${firstDayAfter(firstDayAfter(PERIOD).slice(0, 7)).slice(0, 7)}-15`
    expect(previousPeriod(twoMonthsOn)).not.toBe(PERIOD)
    expect(await sweepRosterMismatches(twoMonthsOn)).toBe(0)
    expect((await p3Items())[0]).toMatchObject({ status: 'open' })

    // Department B's PERIOD proposed: frozen, so the re-check leaves its item alone.
    await ownerPool().query(
      `INSERT INTO accounting_period (id, department_id, year_month, status, proposed_at)
       VALUES ('APER-RM-FROZEN', $1, $2, 'proposed', now())`,
      [world.departmentB, PERIOD],
    )
    expect(await recheckQueueItems({ kinds: ['roster_mismatch'], legalEntityId })).toBe(0)
    expect((await p3Items())[0]).toMatchObject({ status: 'open' })

    // Withdrawn: the shared re-check (`rosterMismatchRecheck`) measures the month in band.
    await ownerPool().query(`UPDATE accounting_period SET status = 'open', proposed_at = NULL WHERE id = 'APER-RM-FROZEN'`)
    expect(await recheckQueueItems({ kinds: ['roster_mismatch'], legalEntityId })).toBe(1)
    expect((await p3Items())[0]).toMatchObject({
      status: 'resolved',
      resolved_by: 'system',
      resolution_kind: 'condition_cleared',
    })
    expect(contractsOf(await openItems())).toEqual([world.p1.id, world.p2.id, world.p6.id].toSorted())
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

/** Moves a contract's PERIOD payable seconds by `delta`, spread over its recorded days and
 *  kept inside (1 h, 24 h] per day. Returns each touched record's original seconds. */
async function shiftPayable(contractId: string, delta: number): Promise<Map<string, number>> {
  const { rows } = await ownerPool().query<{ id: string; payable_seconds: number }>(
    `SELECT id, payable_seconds FROM attendance_record
      WHERE employment_contract_id = $1 AND to_char(entry_date, 'YYYY-MM') = $2
      ORDER BY entry_date`,
    [contractId, PERIOD],
  )
  const original = new Map<string, number>()
  let remaining = delta
  for (const row of rows) {
    if (remaining === 0) break
    const room = remaining > 0 ? 86_400 - row.payable_seconds : 3_600 - row.payable_seconds
    const step = remaining > 0 ? Math.min(remaining, room) : Math.max(remaining, room)
    if (step === 0) continue
    original.set(row.id, row.payable_seconds)
    await setPayableSeconds(row.id, row.payable_seconds + step)
    remaining -= step
  }
  if (remaining !== 0) throw new Error(`shiftPayable: ${remaining} s left over — not enough recorded days`)
  return original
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
