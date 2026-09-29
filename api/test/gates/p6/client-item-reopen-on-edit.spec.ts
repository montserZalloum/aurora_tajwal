import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { seedUser } from '../../fixtures/p0/index.js'
import {
  seedApprovalActionFixture,
  seedChainWorld,
  seedClientApprovalItem,
  seedStationActor,
  seedSubjectAtStation,
} from '../../fixtures/p6/index.js'
import { seedShiftTypesFixture, seedPatternFixture, weekdayMonth } from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `client-item-reopen-on-edit.spec.ts` — gate.md §2 "Platform checks", `api/test/gates/p6/`:
 *
 *   > A phase-3 adjustment or a phase-2 flip on a record with an `approved` client
 *   > item sets it to `reopened`, `reopened_count + 1`, and notifies the client's
 *   > approvers; the earlier approval action remains.
 *
 * The EDIT routes are landed, phase-3/phase-2 code (`PUT /api/attendance/{id}`,
 * `POST /api/flips`); the REOPEN-ON-EDIT behaviour is `ClientApprovalService
 * .reopenOnEdit` (P6-T04, owes it) — this file drives the REAL edit route and
 * asserts on the WORKFLOW row it is supposed to touch, never the other way round.
 *
 * PIN (report, not the brief's guess — the brief named
 * `POST /api/attendance/records/{id}/adjustments`, which does not exist): the
 * landed adjustment route is `PUT /api/attendance/{id}` with `adjustRecordSchema`
 * (`manual-entry.controller.ts:61-69`, permission `attendance.adjustment.create`) —
 * this file uses that route.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** The edit routes are 200 today; `client_approval`
 *   is fixture-written to `approved` as the STARTING state, and
 *   `ClientApprovalService.reopenOnEdit` does not exist, so nothing moves it to
 *   `reopened` — the file is red on `expect(item.state).toBe('reopened')`, never on
 *   a 404 (the edit routes ARE registered) and never on a fixture error.
 * - **Reaches the writer.** `seedClientApprovalItem`/`seedApprovalActionFixture`
 *   write only the STARTING state (an `approved` item, a prior `approve` action);
 *   the `reopened`/`reopened_count`/notification are what the edit is supposed to
 *   produce.
 * - **Golden not from the SUT.** `reopened_count + 1` and the earlier action's
 *   survival are spec §2.4's own words, not a value either edit route computed.
 * - **Negative control is reachable.** Case 3 starts a DIFFERENT item `pending` and
 *   asserts it is UNCHANGED by the same shape of edit — a service that always
 *   flips to `reopened` fails this case, not merely case 1/2's positive claim.
 * - **Pins sourced.** spec §2.4 ¶4 ("a reasoned adjustment... re-opens the item");
 *   `manual-entry.controller.ts:61-69`; `flip.controller.ts` (P2-T10); the earlier
 *   action's survival — AD-3 (append-only, never edited by a later reopen).
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
  // WORKAROUND (found in review; belongs in shared fixture code outside this file's
  // list): `seedExternalRepFixture` (fixtures/p1) derives its user_account id from a
  // LOCAL `n` defaulting to 1, independent of `fixtures/p0`'s module-level
  // `seededUsers` counter every staff `seedUser()` shares; `seedSession`'s own id is
  // `fixtureId('SESS' + userAccountId.slice(-4), 1)`, so the FIRST staff account this
  // file ever seeds and the external client rep `seedChainWorld` seeds right after it
  // can derive the SAME session id from two DIFFERENT user_account ids — a
  // `session_pkey` fixture error, not a red-for-the-right-reason failure. One
  // throwaway `seedUser()` bumps the counter for the rest of this file's run (module
  // state survives `truncateAll()` — only the row itself is truncated).
  await seedUser()
})

afterAll(async () => {
  await app?.close()
})

describe('gates/p6 · client-item-reopen-on-edit (spec §2.4 ¶4)', () => {
  it('a phase-3 adjustment on a record with an approved client item reopens it (RED: P6-T04 unimplemented)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const record = world.records[0]!
    const clientStation = world.chain.stations.find((s) => s.stationKind === 'client_rep')
    const hrStation = world.chain.stations.find((s) => s.stationKind === 'hr')
    if (!clientStation || !hrStation) throw new Error('client-item-reopen-on-edit: chain missing a station')

    // The record's STARTING state: at HR (the client station never holds it, §2.4), an
    // APPROVED client item, and the earlier approve action on record — all fixture-written
    // as the SUBJECT, never the outcome this test asserts.
    await seedSubjectAtStation({ recordId: record.id, stationId: hrStation.id })
    const item = await seedClientApprovalItem({
      n: 1,
      attendanceRecordId: record.id,
      stationId: clientStation.id,
      state: 'approved',
      requiredApprovals: 1,
      openedAt: '2026-05-02T06:00:00Z',
      firstActionAt: '2026-05-02T07:00:00Z',
      completedAt: '2026-05-02T07:00:00Z',
    })
    const priorAction = await seedApprovalActionFixture({
      n: 1,
      subjectRef: record.id,
      stationId: clientStation.id,
      actorId: world.actors.clientRep!.userAccountId,
      decision: 'approve',
      at: '2026-05-02T07:00:00Z',
    })

    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1',
      [record.id],
    )
    const expectedVersion = versionRows[0]?.version ?? 1

    // P6-T02-C FIX (found in review): the workflow supervisor actor does NOT hold
    // `attendance.adjustment.create` (`authz/matrix.ts`: `site_supervisor: D` —
    // only `super_admin`/`project_manager`/`site_manager` do). `asStaff()` holds
    // every permission (support/app.ts's own doc comment) and is not the
    // permission this file is testing, so it is the right caller here.
    const { agent: adjuster } = await app.asStaff()
    const res = await adjuster
      .put(`/api/attendance/${record.id}`)
      .set('Idempotency-Key', 'p6t02c-reopen-adjustment')
      .send({
        kind: 'correction',
        to_seconds: { seconds: record.payableSeconds - 3600 },
        reason_code_id: (await seedReasonCode()).id,
        expected_version: expectedVersion,
      })
    expect(res.status, `PUT /api/attendance/{id} — got ${res.status} (${res.text})`).toBe(200)

    const { rows: itemRows } = await ownerPool().query<{
      state: string
      reopened_count: number
    }>('SELECT state, reopened_count FROM client_approval WHERE id = $1', [item.id])
    const after = itemRows[0]
    expect(after, 'the client_approval row still exists').toBeTruthy()
    expect(after?.state, 'a reasoned adjustment re-opens an approved client item (spec §2.4 ¶4)').toBe('reopened')
    expect(after?.reopened_count, 'reopened_count + 1').toBe(1)

    const { rows: notificationRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification
        WHERE kind = 'client_approval_pending' AND recipient_user_id = $1`,
      [world.actors.clientRep!.userAccountId],
    )
    expect(
      Number(notificationRows[0]?.n),
      'the client\'s approvers are notified (spec §2.4 ¶4)',
    ).toBeGreaterThanOrEqual(1)

    // The earlier approval action is NEVER touched (AD-3 — append-only, and a reopen is a
    // NEW fact, not a rewrite of the old one).
    const { rows: actionRows } = await ownerPool().query<{ decision: string; at: string }>(
      'SELECT decision, at::text FROM approval_action WHERE id = $1',
      [priorAction.id],
    )
    expect(actionRows[0]?.decision, 'the earlier approve action still stands').toBe('approve')
  })

  it('a phase-2 flip on the assignment covering that day reopens the item the same way (RED)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-05-05T06:00:00Z')) // 09:00 Asia/Amman — the flip's own "today"
    try {
      const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 20 })
      const record = world.records[14]! // 2026-05-15 — AFTER the flip's effective_from below
      const clientStation = world.chain.stations.find((s) => s.stationKind === 'client_rep')
      const hrStation = world.chain.stations.find((s) => s.stationKind === 'hr')
      if (!clientStation || !hrStation) throw new Error('client-item-reopen-on-edit: chain missing a station')

      await seedSubjectAtStation({ recordId: record.id, stationId: hrStation.id })
      const item = await seedClientApprovalItem({
        n: 2,
        attendanceRecordId: record.id,
        stationId: clientStation.id,
        state: 'approved',
        requiredApprovals: 1,
        openedAt: '2026-05-16T06:00:00Z',
        firstActionAt: '2026-05-16T07:00:00Z',
        completedAt: '2026-05-16T07:00:00Z',
      })

      const shifts = await seedShiftTypesFixture()
      const replacement = await seedPatternFixture({
        n: 9101,
        code: 'P6T02C-FLIP-REPLACEMENT',
        nameAr: 'نمط بديل — إعادة فتح بند العميل',
        siteId: world.org.siteId,
        departmentId: world.org.openDepartmentId,
        days: weekdayMonth('2026-05', { hours: 12, restWeekdays: [], shiftTypeId: shifts.dailyId }),
      })

      const previewBody = {
        scope_kind: 'contract',
        scope_ref: world.employmentContractId,
        effective_from: '2026-05-10',
        new_pattern_id: replacement.id,
        transition_day_rule: 'split_at_handover',
        reason: 'p6t02c — إعادة فتح بند العميل عبر قلب الروستر',
      }
      // P6-T02-C FIX (found in review): the supervisor does NOT hold
      // `rostering.flip.confirm` (`authz/matrix.ts`: `site_supervisor: D`, only
      // `super_admin`/`project_manager` hold it — "the shipped default"). The
      // workflow-station actor was the wrong caller; a project_manager holds both
      // `rostering.flip.preview` and `.confirm`.
      const flipActor = await seedStationActor(app, {
        roleCode: 'project_manager',
        scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      })
      const preview = await flipActor.agent.post('/api/flips?preview=true').send(previewBody)
      expect(preview.status, `flip preview — got ${preview.status} (${preview.text})`).toBe(201)
      const previewId = (preview.body as { preview_id?: string }).preview_id
      expect(typeof previewId).toBe('string')

      const confirm = await flipActor.agent
        .post('/api/flips')
        .send({ preview_id: previewId, reason: previewBody.reason })
      expect([200, 201], `flip confirm — got ${confirm.status} (${confirm.text})`).toContain(confirm.status)

      const { rows: itemRows } = await ownerPool().query<{ state: string; reopened_count: number }>(
        'SELECT state, reopened_count FROM client_approval WHERE id = $1',
        [item.id],
      )
      const after = itemRows[0]
      expect(after?.state, 'FR-ROS-6: a roster flip re-opens the touched approved day\'s client item too').toBe(
        'reopened',
      )
      expect(after?.reopened_count).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a record whose client item is pending is UNCHANGED by the same shape of edit (negative control)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const record = world.records[0]!
    const clientStation = world.chain.stations.find((s) => s.stationKind === 'client_rep')
    const hrStation = world.chain.stations.find((s) => s.stationKind === 'hr')
    if (!clientStation || !hrStation) throw new Error('client-item-reopen-on-edit: chain missing a station')

    await seedSubjectAtStation({ recordId: record.id, stationId: hrStation.id })
    const item = await seedClientApprovalItem({
      n: 3,
      attendanceRecordId: record.id,
      stationId: clientStation.id,
      state: 'pending',
      requiredApprovals: 1,
      openedAt: '2026-05-02T06:00:00Z',
    })

    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1',
      [record.id],
    )
    // P6-T02-C FIX (same reason as the adjustment case above).
    const { agent: adjusterNegative } = await app.asStaff()
    const res = await adjusterNegative
      .put(`/api/attendance/${record.id}`)
      .set('Idempotency-Key', 'p6t02c-reopen-negative-control')
      .send({
        kind: 'correction',
        to_seconds: { seconds: record.payableSeconds - 3600 },
        reason_code_id: (await seedReasonCode()).id,
        expected_version: versionRows[0]?.version ?? 1,
      })
    expect(res.status).toBe(200)

    const { rows: itemRows } = await ownerPool().query<{ state: string; reopened_count: number }>(
      'SELECT state, reopened_count FROM client_approval WHERE id = $1',
      [item.id],
    )
    expect(itemRows[0]?.state, 'a PENDING item is not the reopen-on-edit predicate\'s subject').toBe('pending')
    expect(itemRows[0]?.reopened_count).toBe(0)
  })
})

async function seedReasonCode(): Promise<{ id: string }> {
  const id = 'P6T02CREOPEN0000000000001'
  await ownerPool().query(
    `INSERT INTO reason_code (id, domain, code, name_ar) VALUES ($1, 'attendance_correction', 'p6t02c-reopen', 'تصحيح اختبار')
     ON CONFLICT (legal_entity_id, domain, code) DO NOTHING`,
    [id],
  )
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM reason_code WHERE domain = 'attendance_correction' AND code = 'p6t02c-reopen'`,
  )
  return { id: rows[0]?.id ?? id }
}
