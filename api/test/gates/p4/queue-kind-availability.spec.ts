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
 * The T14 gate found the review-queue rail disabling the two classification categories that
 * phase 4 has already landed:
 *
 *   > `operations/attendance/queues/queue.service.ts:457` derives `detector_shipped` from
 *   > `PHASE_3_QUEUE_KINDS` only; `T07ReviewQueues.tsx:470` disables the two landed
 *   > classification categories.
 *
 * THE DEFECT THIS PINS. `kindsRail()` builds `shipped` from `PHASE_3_QUEUE_KINDS` alone, so
 * `midnight_ph_choice` and `unauthorised_overtime` — the two kinds `CLASSIFICATION_QUEUE_KINDS`
 * names and whose detectors and queue payloads have already landed (P4-T05, P4-T06, P4-FIX-06) —
 * are reported `detector_shipped: false` and greyed on T-7 as «لم يُشحن الكاشف بعد».
 *
 * It is a RED regression pin for the right reason only. The request reaches the REAL
 * `GET /api/review-queue` route, and the exact per-kind shipment state is compared against the
 * shipped set the contracts already name — the fifteen `PHASE_3_QUEUE_KINDS` plus the three
 * `CLASSIFICATION_QUEUE_KINDS`. The current service fails on exactly those three entries; the
 * fifteen phase-3 kinds stay shipped and the three not-yet-shipped kinds
 * (`cross_statement_duplicate`, `negative_rest_gap`, `advance_recovery`) stay unshipped.
 *
 * NOTHING IS SEEDED. The rail is returned for an empty queue (the P3 read spec already asserts
 * an all-zero scoped rail), so this file needs no fixtures and no setup beyond the HTTP harness:
 * the subject is the static shipment flag, not any count.
 */

/** The two kinds phase 4 opens — the ones the rail must report shipped from now on. */
const LANDED_CLASSIFICATION_KINDS = CLASSIFICATION_QUEUE_KINDS as readonly QueueKind[]

/** The seventeen kinds whose detectors have landed: phase 3's fifteen plus phase 4's two. */
const EXPECTED_SHIPPED: readonly QueueKind[] = [
  ...PHASE_3_QUEUE_KINDS,
  ...LANDED_CLASSIFICATION_KINDS,
]

/** The kinds no phase has shipped yet — still drawn, still greyed (three from phases 3–4, six from
 *  phase 5, two from phase 7). */
const EXPECTED_UNSHIPPED: readonly QueueKind[] = [
  'cross_statement_duplicate',
  'negative_rest_gap',
  'advance_recovery',
  // phase 5's six (spec §3, P5-T02): registered in the contracts and the 0500 CHECK, detectors
  // owed by the payroll lanes (T05, T07, T10, T11, T12, T17). Unshipped until they land.
  'negative_net',
  'tax_brackets_missing',
  'roster_exceeds_nominal',
  'cycle_window_breach',
  'ss_pot_divergence',
  'advance_reconciliation_gap',
  // phase 7's two (spec §2.2 step 5, §2.7, T04s): registered in the contracts and the 0709
  // CHECK, detectors owed by the billing lanes (T05, T10). Unshipped until they land.
  'billing_no_rate',
  'billing_correction_choice',
]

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

    // The rail still draws all twenty, in `QUEUE_KINDS` order (P3-T26's own property).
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
    // without reading the diff: the two classification kinds ship, the not-yet-shipped
    // kinds do not.
    const shipped = body.kinds
      .filter((entry) => entry.detector_shipped)
      .map((entry) => entry.kind)
    const unshipped = body.kinds
      .filter((entry) => !entry.detector_shipped)
      .map((entry) => entry.kind)
    expect(shipped.toSorted()).toEqual([...EXPECTED_SHIPPED].toSorted())
    expect(unshipped).toEqual(EXPECTED_UNSHIPPED)

    // Sanity: the contracts still name exactly the two landed classification kinds this fix
    // flips, and exactly the three not-yet-shipped kinds this file leaves unshipped.
    expect(LANDED_CLASSIFICATION_KINDS).toEqual([
      'midnight_ph_choice',
      'unauthorised_overtime',
      'classification_missing',
    ])
    expect(EXPECTED_UNSHIPPED.slice(0, 3)).toEqual([
      'cross_statement_duplicate',
      'negative_rest_gap',
      'advance_recovery',
    ])
    // Eleven through phase 5 (three phases 3–4, six phase 5); phase 7's two billing kinds
    // (T04s) make it thirteen.
    expect(EXPECTED_UNSHIPPED).toHaveLength(11)
  })
})
