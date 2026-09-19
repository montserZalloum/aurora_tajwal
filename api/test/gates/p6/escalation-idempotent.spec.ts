import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedChainFixture, seedStationActor } from '../../fixtures/p6/index.js'
import { createApprovalService, createEscalationJob, type ActorContext } from '../../../src/surfaces/workflow/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/p6/escalation-idempotent.spec.ts` — P6-T09's own gate (spec §2.6: "sets
 * `escalated_at`", read as "sets it ONCE" — the job does not re-notify the same breach;
 * PD-456's dedupe; PD-465's `runStationEscalation`).
 *
 * M9 (`cases/m/m9-sla-escalation.spec.ts`) proves the escalation job's BASIC behaviour —
 * one breaching record escalates once, a second run at the same `asOf` writes nothing. This
 * file is the one place that proves the harder half the brief asks for by name: a record
 * that STAYS at the same station across two runs on two different days is NOT re-notified
 * (§2.6's "sets `escalated_at`" is a ONE-TIME stamp, not a re-armed clock), and a record
 * that MOVES ON to a new station — through the real `ApprovalService.act`, never a fixture
 * write — and breaches AGAIN there IS notified again, because `escalated_at` resets to NULL
 * on the move (the targeted `approval.service.ts` edit this task's own report names).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Reaches the writer.** Every escalation below runs through the REAL
 *   `EscalationJob.runStationEscalation`; the one state transition case 3 depends on (the
 *   move to the next station) runs through the REAL `ApprovalService.act`, never a direct
 *   UPDATE of `current_station_id`/`escalated_at` — that would assert a fixture's own
 *   arithmetic, not the SUT's.
 * - **Golden not from the SUT.** `24` h is `seedChainFixture`'s own seeded default, the same
 *   one M9 reads back off the row rather than re-typing.
 * - **Negative control is reachable.** Case 2's "not re-notified" is checked against a
 *   notification COUNT that a real first run already made non-zero, never against an empty
 *   table a bug could satisfy by doing nothing at all.
 * - **Tenancy:** none of the three methods here address a row by id over HTTP — the same
 *   reasoning M9's own header gives for why no tenancy probe applies to this job.
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

async function seedBreachingWorld(n: number): Promise<{
  orgOpenDepartmentId: string
  legalEntityId: string
  recordId: string
}> {
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8, restWeekdays: [] })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: '2026-05-05',
    payableSeconds: 8 * 3600,
    deviceSeconds: 8 * 3600,
  })
  return { orgOpenDepartmentId: org.openDepartmentId, legalEntityId: org.legalEntityId, recordId: record.id }
}

async function placeAtStation(recordId: string, stationId: string, since: string): Promise<void> {
  await ownerPool().query(
    `UPDATE attendance_record
        SET status = 'in_chain', current_station_id = $2, current_station_since = $3::timestamptz
      WHERE id = $1`,
    [recordId, stationId, since],
  )
}

describe('gates/p6 · escalation-idempotent (spec §2.6, PD-456, PD-465)', () => {
  it('two runs of runStationEscalation at the SAME asOf escalate and notify exactly once (PD-456 dedupe)', async () => {
    const world = await seedBreachingWorld(9601)
    const chain = await seedChainFixture({ n: 9601, scopeRef: world.orgOpenDepartmentId, clientApprovalEnabled: false })
    const station = chain.stations.find((s) => s.stationKind === 'supervisor')
    if (!station) throw new Error('escalation-idempotent case 1: no supervisor station')

    const asOf = new Date('2026-05-10T12:00:00Z')
    await placeAtStation(world.recordId, station.id, new Date(asOf.getTime() - 25 * 3_600_000).toISOString())
    const head = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.orgOpenDepartmentId }],
    })

    const first = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))
    expect(first, 'the one breaching record').toBe(1)

    const second = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, asOf.toISOString()))
    expect(second, 'the SAME asOf again — escalated_at IS NULL is already false').toBe(0)

    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE kind = 'sla_breach' AND recipient_user_id = $1`,
      [head.userAccountId],
    )
    expect(Number(rows[0]?.n), 'one notification, never a duplicate from the second run').toBe(1)
  })

  it('a record still stuck at the SAME station the next day is NOT re-notified — escalated_at is set ONCE (spec §2.6)', async () => {
    const world = await seedBreachingWorld(9602)
    const chain = await seedChainFixture({ n: 9602, scopeRef: world.orgOpenDepartmentId, clientApprovalEnabled: false })
    const station = chain.stations.find((s) => s.stationKind === 'supervisor')
    if (!station) throw new Error('escalation-idempotent case 2: no supervisor station')

    const day1 = new Date('2026-05-10T12:00:00Z')
    await placeAtStation(world.recordId, station.id, new Date(day1.getTime() - 25 * 3_600_000).toISOString())
    const head = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.orgOpenDepartmentId }],
    })

    const firstRun = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, day1.toISOString()))
    expect(firstRun, 'a REAL first pass that DID escalate something (§2.5 A negative-control reach)').toBe(1)
    const { rows: afterFirst } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE kind = 'sla_breach' AND recipient_user_id = $1`,
      [head.userAccountId],
    )
    expect(Number(afterFirst[0]?.n)).toBe(1)

    // current_station_since is UNCHANGED — the record never moved. A day later, still at the
    // same station, still just as far past the SLA (further, if anything).
    const day2 = new Date(day1.getTime() + 24 * 3_600_000)
    const nextDayRun = await withTransaction((tx) => createEscalationJob().runStationEscalation(tx, day2.toISOString()))
    expect(nextDayRun, 'escalated_at already set — nothing left to escalate').toBe(0)

    const { rows: afterSecondDay } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE kind = 'sla_breach' AND recipient_user_id = $1`,
      [head.userAccountId],
    )
    expect(Number(afterSecondDay[0]?.n), 'still one — a still-stuck record is not re-notified the next day').toBe(1)

    // A raw Date read + `.toISOString()` in JS — never `timestamptz::text` (session memory
    // "Instants on the wire": Postgres's own `::text` rendering is space/`+00`, not
    // ISO-8601's `T`/`Z`, so a cast-to-text read can never equal a `.toISOString()` golden).
    const { rows: recordRows } = await ownerPool().query<{ escalated_at: Date | null }>(
      'SELECT escalated_at FROM attendance_record WHERE id = $1',
      [world.recordId],
    )
    expect(
      recordRows[0]?.escalated_at?.toISOString(),
      'escalated_at is the FIRST run\'s asOf, never overwritten',
    ).toBe(day1.toISOString())
  })

  it('a record that MOVES ON via ApprovalService.act and breaches AGAIN at the next station IS notified again (escalated_at resets on the move)', async () => {
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 9603 })
    const contract = await seedContractFixture({
      n: 9603,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8, restWeekdays: [] })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-05',
      payableSeconds: 8 * 3600,
      deviceSeconds: 8 * 3600,
    })

    // A two-station chain this case controls fully, rather than reading past
    // `seedChainFixture`'s default four — station 1 escalates to department_head, station 2
    // (a DIFFERENT role) to payroll_accountant, so "notified again" cannot be satisfied by
    // the FIRST notification still sitting in the table.
    const chain = await seedChainFixture({
      n: 9603,
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: false,
      stations: [
        {
          sequence: 1,
          stationKind: 'supervisor',
          roleCode: 'site_supervisor',
          turnaroundSlaHours: 24,
          escalatesToRoleCode: 'department_head',
        },
        {
          sequence: 2,
          stationKind: 'hr',
          roleCode: 'hr',
          turnaroundSlaHours: 24,
          escalatesToRoleCode: 'payroll_accountant',
        },
      ],
    })
    const station1 = chain.stations[0]
    const station2 = chain.stations[1]
    if (!station1 || !station2) throw new Error('escalation-idempotent case 3: chain missing a station')

    const asOf1 = new Date('2026-05-10T12:00:00Z')
    await placeAtStation(record.id, station1.id, new Date(asOf1.getTime() - 25 * 3_600_000).toISOString())

    const deptHead = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const payrollAccountant = await seedStationActor(app, {
      roleCode: 'payroll_accountant',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const supervisor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })

    const firstEscalation = await withTransaction((tx) =>
      createEscalationJob().runStationEscalation(tx, asOf1.toISOString()),
    )
    expect(firstEscalation, 'breaches at station 1').toBe(1)
    const { rows: headNotified } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE kind = 'sla_breach' AND recipient_user_id = $1`,
      [deptHead.userAccountId],
    )
    expect(Number(headNotified[0]?.n), 'department_head notified once for the station-1 breach').toBe(1)

    // THE MOVE — through the real SUT, never a fixture write (ORCHESTRATION §2.5 A).
    const actor: ActorContext = {
      actorId: supervisor.userAccountId,
      actingForUserId: null,
      delegationId: null,
      realm: 'staff',
      legalEntityId: org.legalEntityId,
    }
    const actResult = await createApprovalService().act(
      station1.id,
      { subject_kind: 'attendance_record', subject_ref: record.id, decision: 'approve', note: null },
      actor,
    )
    expect(actResult.moved_to_station?.id, 'lands at station 2').toBe(station2.id)

    const { rows: movedRows } = await ownerPool().query<{
      current_station_id: string | null
      escalated_at: Date | null
    }>('SELECT current_station_id, escalated_at FROM attendance_record WHERE id = $1', [record.id])
    expect(movedRows[0]?.current_station_id).toBe(station2.id)
    expect(
      movedRows[0]?.escalated_at,
      'escalated_at RESET to NULL on the move — station 2 has not had a chance to breach yet',
    ).toBeNull()

    // Fast-forward: station 2 now breaches too, two days later.
    const asOf2 = new Date(asOf1.getTime() + 2 * 24 * 3_600_000)
    await ownerPool().query(
      `UPDATE attendance_record SET current_station_since = $2::timestamptz WHERE id = $1`,
      [record.id, new Date(asOf2.getTime() - 25 * 3_600_000).toISOString()],
    )

    const secondEscalation = await withTransaction((tx) =>
      createEscalationJob().runStationEscalation(tx, asOf2.toISOString()),
    )
    expect(secondEscalation, 'breaches AGAIN at the new station').toBe(1)

    const { rows: acctNotified } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE kind = 'sla_breach' AND recipient_user_id = $1`,
      [payrollAccountant.userAccountId],
    )
    expect(
      Number(acctNotified[0]?.n),
      'payroll_accountant (station 2\'s escalation target) IS notified — the move did not leave the record silently escalated forever',
    ).toBe(1)
  })
})
