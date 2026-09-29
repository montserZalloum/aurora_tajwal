import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedChainWorld } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `reopen-on-edit-reenters-chain.spec.ts` — P6-T04's own gate (spec §2.2's state
 * machine: "approved --reopen (roster flip FR-ROS-6, or a phase-3 adjustment after
 * approval)--> reopened → submit → in_chain @ first station"; FR-ROS-6).
 *
 * `client-item-reopen-on-edit.spec.ts` (also this task's) drives the SAME edit route and
 * asserts on `client_approval`; THIS file asserts on the OTHER half of the same edit —
 * the record's OWN `attendance_record.status`/`current_station_id`/`payroll_eligible`
 * and the `approval_action(decision='reopen')` row FR-ROS-6's "re-open only the touched
 * approved days" implies but the client-item file does not check.
 *
 * TENANCY: `PUT /api/attendance/{id}` already 404s across entities —
 * `api/test/gates/p3/tenancy-probe.spec.ts` (cited by `manual-entry.controller.ts`'s own
 * header, "the two routes tenancy-probe.spec.ts probes") — this file adds no second
 * tenancy case for the same route.
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
  // Same session-id-collision workaround `client-item-reopen-on-edit.spec.ts` documents
  // (fixtures/p1's `seedExternalRepFixture` vs fixtures/p0's `seedUser` counter) — this
  // file seeds no external actor, but the first staff account any file seeds shares the
  // same module-level counter, so one throwaway call keeps this file independent of
  // whichever spec ran before it in the same worker.
  await seedUser()
})

afterAll(async () => {
  await app?.close()
})

async function seedReasonCode(): Promise<{ id: string }> {
  const id = 'P6T04REOPENCHAIN00000001'
  await ownerPool().query(
    `INSERT INTO reason_code (id, domain, code, name_ar) VALUES ($1, 'attendance_correction', 'p6t04-reopen-chain', 'تصحيح اختبار')
     ON CONFLICT (legal_entity_id, domain, code) DO NOTHING`,
    [id],
  )
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM reason_code WHERE domain = 'attendance_correction' AND code = 'p6t04-reopen-chain'`,
  )
  return { id: rows[0]?.id ?? id }
}

describe('gates/p6 · reopen-on-edit-reenters-chain (spec §2.2, FR-ROS-6)', () => {
  it('an APPROVED record edited through PUT /api/attendance/{id} re-enters the chain at its first station', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const record = world.records[0]!
    const firstStation = world.chain.stations.find((s) => s.sequence === 1)
    if (!firstStation) throw new Error('reopen-on-edit-reenters-chain: chain missing its first station')

    // The record's STARTING state, fixture-written directly (ORCHESTRATION §2.5 A — a
    // fixture creates the SUBJECT, never the OUTCOME): `approved`, no current station,
    // `payroll_eligible` true (generated from `status = 'approved'` alone, 0602).
    await ownerPool().query(
      `UPDATE attendance_record
          SET status = 'approved', current_station_id = NULL, current_station_since = NULL
        WHERE id = $1`,
      [record.id],
    )
    const { rows: beforeRows } = await ownerPool().query<{ version: number; payroll_eligible: boolean }>(
      'SELECT version, payroll_eligible FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(beforeRows[0]?.payroll_eligible, 'the fixture wrote approved — payroll_eligible follows it').toBe(true)
    const expectedVersion = beforeRows[0]?.version ?? 1

    const { agent: adjuster } = await app.asStaff()
    const res = await adjuster
      .put(`/api/attendance/${record.id}`)
      .set('Idempotency-Key', 'p6t04-reopen-reenters-chain')
      .send({
        kind: 'correction',
        to_seconds: { seconds: record.payableSeconds - 3600 },
        reason_code_id: (await seedReasonCode()).id,
        expected_version: expectedVersion,
      })
    expect(res.status, `PUT /api/attendance/{id} — got ${res.status} (${res.text})`).toBe(200)

    const { rows: afterRows } = await ownerPool().query<{
      status: string
      current_station_id: string | null
      payroll_eligible: boolean
    }>('SELECT status, current_station_id, payroll_eligible FROM attendance_record WHERE id = $1', [record.id])
    const after = afterRows[0]
    expect(after?.status, 'reopened → submit → in_chain @ first station (spec §2.2)').toBe('in_chain')
    expect(after?.current_station_id, 'lands at the CHAIN\'S FIRST station, never an arbitrary one').toBe(
      firstStation.id,
    )
    expect(
      after?.payroll_eligible,
      'payroll_eligible is generated from status ALONE (0602) — no longer approved, no longer eligible',
    ).toBe(false)

    const { rows: actionRows } = await ownerPool().query<{
      decision: string
      to_station_id: string | null
      subject_hours_snapshot: number | null
    }>(
      `SELECT decision, to_station_id, subject_hours_snapshot FROM approval_action
        WHERE subject_kind = 'attendance_record' AND subject_ref = $1 AND decision = 'reopen'`,
      [record.id],
    )
    expect(actionRows, 'AD-3: the reopen is evidence on the record\'s timeline').toHaveLength(1)
    expect(actionRows[0]?.to_station_id, 'to_station_id names where the reopen landed it').toBe(firstStation.id)
  })

  it('a CAPTURED record edited through PUT /api/attendance/{id} is left exactly where it is', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const record = world.records[0]!
    // Fixture default (`seedAttendanceRecordFixture({..., status: 'captured'})`,
    // `subjects.ts`) — no placement helper touches it, so it starts `captured` with no
    // current station, exactly what this case needs as its STARTING state.

    const { rows: versionRows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1',
      [record.id],
    )
    const { agent: adjuster } = await app.asStaff()
    const res = await adjuster
      .put(`/api/attendance/${record.id}`)
      .set('Idempotency-Key', 'p6t04-reopen-captured-unchanged')
      .send({
        kind: 'correction',
        to_seconds: { seconds: record.payableSeconds - 3600 },
        reason_code_id: (await seedReasonCode()).id,
        expected_version: versionRows[0]?.version ?? 1,
      })
    expect(res.status, `PUT /api/attendance/{id} — got ${res.status} (${res.text})`).toBe(200)

    const { rows: afterRows } = await ownerPool().query<{ status: string; current_station_id: string | null }>(
      'SELECT status, current_station_id FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(
      afterRows[0]?.status,
      'FR-ROS-6/§2.2: only an APPROVED record re-enters the chain — captured is not touched',
    ).toBe('captured')
    expect(afterRows[0]?.current_station_id).toBeNull()

    const { rows: actionRows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM approval_action
        WHERE subject_kind = 'attendance_record' AND subject_ref = $1 AND decision = 'reopen'`,
      [record.id],
    )
    expect(Number(actionRows[0]?.n), 'no reopen action for a record that never reopened').toBe(0)
  })
})
