import {
  CLASSIFICATION_QUEUE_KINDS,
  PHASE_3_QUEUE_KINDS,
  QUEUE_KINDS,
  type QueueKind,
  type ReviewQueueListResponse,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P4-FIX-07 — T-7 category availability (P4-T14 repair scope 3).
 *
 * The T14 gate found the review-queue rail disabling classification categories that phase 4
 * had already landed, including the PD-661 cross-contract repair blocker:
 *
 *   > `operations/attendance/queues/queue.service.ts:457` derives `detector_shipped` from
 *   > `PHASE_3_QUEUE_KINDS` only; `T07ReviewQueues.tsx:470` disables the two landed
 *   > classification categories.
 *
 * THE DEFECT THIS PINS. `kindsRail()` builds `shipped` from `PHASE_3_QUEUE_KINDS` alone, so
 * every kind `CLASSIFICATION_QUEUE_KINDS` names, including `cross_contract_overlap`, must be
 * reported `detector_shipped: true` and remain enabled on T-7.
 *
 * It is a RED regression pin for the right reason only. The request reaches the REAL
 * `GET /api/review-queue` route, and the exact per-kind shipment state is compared against the
 * shipped set the contracts already name — the fifteen `PHASE_3_QUEUE_KINDS`, the four
 * `CLASSIFICATION_QUEUE_KINDS`, and the landed payroll/billing detectors. The two remaining
 * unshipped kinds (`roster_exceeds_nominal`, `ss_pot_divergence`) stay greyed.
 *
 * NOTHING IS SEEDED. The rail is returned for an empty queue (the P3 read spec already asserts
 * an all-zero scoped rail), so this file needs no fixtures and no setup beyond the HTTP harness:
 * the subject is the static shipment flag, not any count.
 */

/** The classification kinds the rail must report shipped from now on. */
const LANDED_CLASSIFICATION_KINDS = CLASSIFICATION_QUEUE_KINDS as readonly QueueKind[]

/** The kinds whose detectors have landed: phase 3's fifteen, the classification kinds, and every payroll/
 *  billing kind that raises an item (R02-012). */
const EXPECTED_SHIPPED: readonly QueueKind[] = [
  ...PHASE_3_QUEUE_KINDS,
  ...LANDED_CLASSIFICATION_KINDS,
  'negative_net',
  'tax_brackets_missing',
  'cycle_window_breach',
  'advance_reconciliation_gap',
  'advance_recovery',
  'negative_rest_gap',
  'cross_statement_duplicate',
  'billing_no_rate',
  'billing_correction_choice',
  // PD-673 §10 / WS-C1: `segment_conflict` is a new kind the plan adds, and WS-C1 landed the
  // detector that raises it (`segments/segment-arrival.ts`, the held-or-effective arrival path).
  // It ships, so the rail must not grey it out — a rail that reports "no detector" for a kind
  // the arrival path already opens tells the supervisor nothing will ever surface it. The
  // un-shipped half below is unchanged: `roster_exceeds_nominal` (a halt flag that raises
  // nothing) and `ss_pot_divergence` (a kind with no detector) are still detector-less.
  'segment_conflict',
  // G-93: approval, attendance-write, classification-completion, and payroll rechecks raise
  // the measured conflict kind, so T-7 must advertise its detector as shipped.
  'sick_leave_attendance_conflict',
]

/** Still drawn, still greyed: a halt flag that never raises an item, and a kind with no detector. */
const EXPECTED_UNSHIPPED: readonly QueueKind[] = ['roster_exceeds_nominal', 'ss_pot_divergence']

describe('GET /api/review-queue — T-7 category availability (P4-FIX-07)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('reports exactly the landed detectors shipped and the not-yet-shipped kinds unshipped', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/review-queue')
    expect(response.status, response.text).toBe(200)
    const body = response.body as ReviewQueueListResponse

    // The rail still draws every registered kind in `QUEUE_KINDS` order (P3-T26's own property).
    expect(body.kinds.map((entry) => entry.kind)).toEqual([...QUEUE_KINDS])

    // THE FALSIFIER: the entire per-kind shipment state, compared as one mapping. The current
    // service answers `false` for `midnight_ph_choice` and `unauthorised_overtime`, so the diff
    // below names exactly those two.
    const observed = Object.fromEntries(
      body.kinds.map((entry) => [entry.kind, entry.detector_shipped]),
    )
    const expected = Object.fromEntries(
      QUEUE_KINDS.map((kind) => [kind, EXPECTED_SHIPPED.includes(kind)]),
    )
    expect(observed).toEqual(expected)

    // The same fact stated as the exact shipped/unshipped sets, so the intent is legible
    // without reading the diff: the classification kinds ship, the not-yet-shipped
    // kinds do not.
    const shipped = body.kinds
      .filter((entry) => entry.detector_shipped)
      .map((entry) => entry.kind)
    const unshipped = body.kinds
      .filter((entry) => !entry.detector_shipped)
      .map((entry) => entry.kind)
    expect(shipped.toSorted()).toEqual([...EXPECTED_SHIPPED].toSorted())
    expect(unshipped).toEqual(EXPECTED_UNSHIPPED)

    // Sanity: the contracts name all landed classification kinds and exactly two
    // not-yet-shipped kinds this file leaves unshipped.
    expect(LANDED_CLASSIFICATION_KINDS).toEqual([
      'midnight_ph_choice',
      'unauthorised_overtime',
      'classification_missing',
      'cross_contract_overlap',
    ])
    // R02-012: only the halt flag and the detector-less kind remain unshipped.
    expect(EXPECTED_UNSHIPPED).toEqual(['roster_exceeds_nominal', 'ss_pot_divergence'])
  })
})
