import { describe, expect, it } from 'vitest'
import { createCleaningEngine, createPairingService } from '../../../src/operations/attendance/index.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRuleLayer,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

const DAY = '2026-07-22'
const FIXTURE_N = 9722

describe('automatic pairing reconciles its open T-7 residue item', () => {
  it('resolves the kept IN ticket when the PD-342 roster rescue pairs it to the discarded noise OUT', async () => {
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture({ n: FIXTURE_N })
    const person = await seedPersonFixture({ n: FIXTURE_N, nameAr: 'مطابقة نافذة الروستر' })
    const contract = await seedContractFixture({
      n: FIXTURE_N,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedRosterCoverFixture({
      contractIds: [contract.id],
      period: DAY.slice(0, 7),
      hours: 12,
      restWeekdays: [],
      siteId: org.siteId,
    })

    const batch = await seedImportBatchFixture({
      siteId: org.siteId,
      windowStart: DAY,
      windowEnd: DAY,
      rowCount: 3,
    })
    await seedPunchEventsFixture(
      batch.id,
      [
        {
          sourceRowNo: 129,
          deviceSerial: `R03-002-${FIXTURE_N}`,
          rawBadge: `R03-002-E04-${FIXTURE_N}`,
          punchedAt: ammanInstant(DAY, '18:07'),
          punchState: 'check_out',
          personId: person.id,
          resolutionStatus: 'resolved',
          resolutionReason: 'matched_identifier',
        },
        {
          sourceRowNo: 130,
          deviceSerial: `R03-002-${FIXTURE_N}`,
          rawBadge: `R03-002-E04-${FIXTURE_N}`,
          punchedAt: ammanInstant(DAY, '18:04'),
          punchState: 'check_in',
          personId: person.id,
          resolutionStatus: 'resolved',
          resolutionReason: 'matched_identifier',
        },
        {
          sourceRowNo: 131,
          deviceSerial: `R03-002-${FIXTURE_N}`,
          rawBadge: `R03-002-E04-${FIXTURE_N}`,
          punchedAt: ammanInstant(DAY, '06:10'),
          punchState: 'check_in',
          personId: person.id,
          resolutionStatus: 'resolved',
          resolutionReason: 'matched_identifier',
        },
      ],
      { deviceSiteId: org.siteId },
    )

    // Rows 130 → 129 are adjacent, three minutes apart, and both land after this roster's
    // 18:00 end. Cleanup discards that noise pair while leaving row 131 kept. Seed the open
    // system T-7 item as residue from the earlier pass that saw only the kept IN; the current
    // roster-aware pass must reconcile that existing item when it claims row 131.
    await createCleaningEngine().clean(batch.id)
    const { rows: rosterRows } = await ownerPool().query<{
      window_start: string
      window_end: string
    }>(
      `SELECT window_start::text AS window_start, window_end::text AS window_end
         FROM rostering_shift_windows(ARRAY[$1]::text[], $2::date, $2::date)`,
      [person.id, DAY],
    )
    expect(rosterRows).toEqual([{ window_start: '06:00:00', window_end: '18:00:00' }])

    const { rows: punchRows } = await ownerPool().query<{
      id: string
      source_row_no: number
      cleaning_state: string
      punch_state: string
      local_time: string
    }>(
      `SELECT id, source_row_no, cleaning_state, punch_state,
              to_char(punched_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS local_time
         FROM punch_event WHERE import_batch_id = $1 ORDER BY source_row_no`,
      [batch.id],
    )
    const bySourceRow = new Map(punchRows.map((row) => [row.source_row_no, row]))
    const strayIn = bySourceRow.get(131)
    const noiseIn = bySourceRow.get(130)
    const noiseOut = bySourceRow.get(129)
    expect(strayIn?.cleaning_state).toBe('kept')
    expect(noiseIn?.cleaning_state).toBe('discarded_noise')
    expect(noiseOut?.cleaning_state).toBe('discarded_noise')
    expect(noiseIn?.punch_state).toBe('check_in')
    expect(noiseOut?.punch_state).toBe('check_out')
    expect(noiseIn?.local_time).toBe('18:04')
    expect(noiseOut?.local_time).toBe('18:07')
    if (!strayIn || !noiseOut) throw new Error('fixture must contain row 131 IN and row 129 OUT')

    const { rows: laterKeptOuts } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM punch_event
        WHERE import_batch_id = $1 AND punch_state = 'check_out' AND cleaning_state = 'kept'
          AND punched_at > $2::timestamptz AND punched_at <= $2::timestamptz + interval '20 hours'`,
      [batch.id, ammanInstant(DAY, '06:10')],
    )
    expect(laterKeptOuts, 'the only later OUT is the discarded row 129').toHaveLength(0)

    const priorHumanDecision = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: strayIn.id },
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      importBatchId: batch.id,
      period: DAY.slice(0, 7),
      status: 'resolved',
      resolutionKind: 'discarded',
      resolvedBy: 'reviewer-r03-002',
    })
    const queueItem = await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: strayIn.id },
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      importBatchId: batch.id,
      period: DAY.slice(0, 7),
    })

    const { rows: queueBefore } = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM review_queue_item WHERE id = $1`,
      [queueItem.id],
    )
    expect(queueBefore, 'the prior pairing pass left one open system item for the kept unmatched IN').toHaveLength(1)
    expect(queueBefore[0]?.status).toBe('open')

    await createPairingService().pair(batch.id, 'oldest_plausible')

    const { rows: pairs } = await ownerPool().query<{
      id: string
      in_event_id: string
      out_event_id: string
      pairing_method: string
      duration_seconds: number
    }>(
      `SELECT id, in_event_id, out_event_id, pairing_method, duration_seconds
         FROM punch_pair WHERE import_batch_id = $1`,
      [batch.id],
    )
    expect(pairs).toHaveLength(1)
    const pair = pairs[0]
    expect(pair).toMatchObject({
      in_event_id: strayIn.id,
      out_event_id: noiseOut.id,
      pairing_method: 'roster_window',
      duration_seconds: 43_020,
    })

    const { rows: queueAfter } = await ownerPool().query<{
      id: string
      status: string
      resolution_kind: string | null
      resolution_ref: Record<string, unknown> | null
      resolved_by: string | null
    }>(
      `SELECT id, status, resolution_kind, resolution_ref, resolved_by
         FROM review_queue_item WHERE id = $1`,
      [queueBefore[0]!.id],
    )
    expect(queueAfter[0]).toMatchObject({
      id: queueBefore[0]!.id,
      status: 'resolved',
      resolution_kind: 'paired',
      resolution_ref: { punch_pair_id: pair!.id },
      resolved_by: 'system',
    })

    const { rows: humanDecisionAfter } = await ownerPool().query<{
      status: string
      resolution_kind: string | null
      resolved_by: string | null
    }>(
      `SELECT status, resolution_kind, resolved_by FROM review_queue_item WHERE id = $1`,
      [priorHumanDecision.id],
    )
    expect(humanDecisionAfter).toEqual([
      { status: 'resolved', resolution_kind: 'discarded', resolved_by: 'reviewer-r03-002' },
    ])

    const { rows: resolutionAudits } = await ownerPool().query<{
      actor_id: string | null
      actor_role: string | null
      realm: string | null
      action: string
      before_status: string | null
      after_status: string | null
      after_resolution_kind: string | null
      after_resolved_by: string | null
      after_resolution_ref: Record<string, unknown> | null
    }>(
      `SELECT actor_id, actor_role, realm, action,
              before->>'status' AS before_status, after->>'status' AS after_status,
              after->>'resolution_kind' AS after_resolution_kind,
              after->>'resolved_by' AS after_resolved_by,
              after->'resolution_ref' AS after_resolution_ref
         FROM audit_event
        WHERE legal_entity_id = $1 AND entity_type = 'review_queue_item' AND entity_id = $2
          AND action = 'update'`,
      [org.legalEntityId, queueBefore[0]!.id],
    )
    expect(resolutionAudits).toEqual([
      {
        actor_id: 'system',
        actor_role: '',
        realm: 'staff',
        action: 'update',
        before_status: 'open',
        after_status: 'resolved',
        after_resolution_kind: 'paired',
        after_resolved_by: 'system',
        after_resolution_ref: { punch_pair_id: pair!.id },
      },
    ])
  })
})
