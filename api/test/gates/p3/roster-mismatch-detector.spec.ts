import {
  type MismatchResponse,
  type ReviewQueueListResponse,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildScopeContext } from '../../../src/kernel/iam/index.js'
import { detectRosterMismatches } from '../../../src/operations/attendance/index.js'
import { seedSession, seedUser } from '../../fixtures/p0/index.js'
import {
  DECLARED_PER_CONTRACT,
  P2_ACTUAL_SECONDS,
  P3_ACTUAL_SECONDS,
  PERIOD,
  rosterSecondsFor,
  seedAttendanceRuleLayer,
  seedComparisonWorld,
} from '../../fixtures/p3/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-T33 — the write-side half of §2.13's three-way comparison. The T13 GET is deliberately
 * pure (PD-312); this explicit job calls the SAME computation and raises one open item per
 * beyond-band contract-month through the queue writer. The six-contract comparison fixture
 * has four findings and two controls, including a declaration-only finding and a contract
 * with no declaration. A second run must not duplicate any subject.
 */
/** PD-546: the band each item records is the contract's resolved `grace_policy` band — the
 *  shipped rule layer carries the template default, 24 h. */
const RULE_BAND_SECONDS = 24 * 3600

describe('detectRosterMismatches — P3-T33 (PD-311/PD-312/PD-546)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('raises the four beyond-band contract-months with exact evidence, exposes their ids on both reads, and reruns without duplicates', async () => {
    await seedAttendanceRuleLayer()
    const world = await seedComparisonWorld()
    const actor = await seedUser({
      login: 'p3-t33-detector',
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
    })
    const ctx = await buildScopeContext(await seedSession(actor.id), '2026-08-06')
    const { agent } = await app.asStaff()

    await detectRosterMismatches(ctx, PERIOD)

    const queueResponse = await agent.get('/api/review-queue?kind=roster_mismatch')
    expect(queueResponse.status, queueResponse.text).toBe(200)
    const firstQueue = queueResponse.body as ReviewQueueListResponse
    expect(firstQueue.total_row_count).toBe(4)
    expect(firstQueue.rows).toHaveLength(4)

    const p1Roster = rosterSecondsFor(8)
    const expected = new Map<string, Record<string, number | null>>([
      [
        world.p1.id,
        {
          roster_seconds: p1Roster,
          declared_seconds: DECLARED_PER_CONTRACT,
          actual_seconds: p1Roster,
          deviation_vs_roster: 0,
          deviation_vs_declared: p1Roster - DECLARED_PER_CONTRACT,
          tolerance_seconds: RULE_BAND_SECONDS,
        },
      ],
      [
        world.p2.id,
        {
          roster_seconds: p1Roster,
          declared_seconds: DECLARED_PER_CONTRACT,
          actual_seconds: P2_ACTUAL_SECONDS,
          deviation_vs_roster: P2_ACTUAL_SECONDS - p1Roster,
          deviation_vs_declared: P2_ACTUAL_SECONDS - DECLARED_PER_CONTRACT,
          tolerance_seconds: RULE_BAND_SECONDS,
        },
      ],
      [
        world.p3.id,
        {
          roster_seconds: p1Roster,
          declared_seconds: null,
          actual_seconds: P3_ACTUAL_SECONDS,
          deviation_vs_roster: P3_ACTUAL_SECONDS - p1Roster,
          deviation_vs_declared: null,
          tolerance_seconds: RULE_BAND_SECONDS,
        },
      ],
      [
        world.p6.id,
        {
          roster_seconds: 0,
          declared_seconds: DECLARED_PER_CONTRACT,
          actual_seconds: 0,
          deviation_vs_roster: 0,
          deviation_vs_declared: -DECLARED_PER_CONTRACT,
          tolerance_seconds: RULE_BAND_SECONDS,
        },
      ],
    ])

    const itemIdByContract = new Map<string, string>()
    for (const item of firstQueue.rows) {
      expect(item.kind).toBe('roster_mismatch')
      const subject = item.subject_ref as { employment_contract_id: string; period: string }
      expect(subject.period).toBe(PERIOD)
      expect(item.evidence).toEqual(expected.get(subject.employment_contract_id))
      itemIdByContract.set(subject.employment_contract_id, item.id)
    }
    expect([...itemIdByContract.keys()].toSorted()).toEqual([...expected.keys()].toSorted())

    const mismatchResponse = await agent.get(`/api/attendance/mismatch?period=${PERIOD}`)
    expect(mismatchResponse.status, mismatchResponse.text).toBe(200)
    const mismatch = mismatchResponse.body as MismatchResponse
    for (const row of mismatch.rows) {
      expect(row.review_queue_item_id).toBe(itemIdByContract.get(row.employment_contract_id) ?? null)
    }

    await detectRosterMismatches(ctx, PERIOD)
    const rerunResponse = await agent.get('/api/review-queue?kind=roster_mismatch')
    expect(rerunResponse.status, rerunResponse.text).toBe(200)
    const rerun = rerunResponse.body as ReviewQueueListResponse
    expect(rerun.total_row_count).toBe(4)
    expect(rerun.rows.map((row) => row.id).toSorted()).toEqual(
      [...itemIdByContract.values()].toSorted(),
    )
  })
})
