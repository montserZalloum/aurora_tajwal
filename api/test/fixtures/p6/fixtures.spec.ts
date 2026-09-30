import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'
import { seedChainFixture, seedSubjectAtStation } from './chains.js'
import { seedChainWorld } from './subjects.js'

/**
 * Re-pinned by PD-650/PD-653: a client station holds the approval subject.
 * This smoke spec covers legacy helpers used by phase-2/3 regression cases;
 * engine cases use the daily-sheet fixture.
 *
 * The P6-T02a fixture smoke spec — the proof that the phase-6 shared fixtures
 * compose with the landed migrations (0601–0607, `a1d4345`) before any wave-1
 * lane depends on them.
 *
 * ## §2.5 A checks
 * - **Reaches the writer.** `seedChainWorld`'s records are read back from
 *   `attendance_record` by `seedAttendanceRecordFixture` itself (not
 *   asserted-and-trusted here); `status = 'captured'` and the payable/device
 *   seconds are read back from the database, never assumed from the options
 *   object passed in.
 * - **Golden not from the SUT.** The station order, kinds and derived flags
 *   are spec §2.1/§1.1's own text and PD-457, not a value the (nonexistent)
 *   `ChainService` produced.
 * - **Negative control is reachable.** `seedSubjectAtStation` is exercised
 *   against a record that starts `captured`/`current_station_id IS NULL`, so
 *   the CHECK `attendance_record_station_matches_status` (0602) is proven to
 *   hold on the AFTER state, not merely assumed never to have been violated.
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app.close()
})

describe('p6 fixtures · seedChainWorld composes with the landed 06xx migrations', () => {
  it('builds an org, records, a chain and four actors in under 5 s (client approval off)', async () => {
    const startedAt = Date.now()
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    expect(Date.now() - startedAt).toBeLessThan(5000)

    expect(world.org.legalEntityId).toBeTruthy()
    expect(world.records).toHaveLength(3)
    expect(world.chain.stations).toHaveLength(3)
    expect(world.actors.clientRep).toBeUndefined()

    const { rows } = await ownerPool().query<{
      status: string
      payable_seconds: number
      device_seconds: number
      department_id: string
    }>(
      `SELECT status, payable_seconds, device_seconds, department_id
         FROM attendance_record WHERE id = ANY($1::text[]) ORDER BY entry_date`,
      [world.records.map((r) => r.id)],
    )
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(row.status).toBe('captured')
      expect(Number(row.payable_seconds)).toBe(8 * 3600)
      expect(Number(row.device_seconds)).toBe(8 * 3600)
      expect(row.department_id).toBe(world.org.openDepartmentId)
    }
  })

  it('builds five actors when client approval is on', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    expect(world.chain.stations).toHaveLength(4)
    expect(world.actors.clientRep).toBeDefined()
  })
})

describe('p6 fixtures · PD-650/PD-653: every attendance station holds the daily sheet', () => {
  it('client approval OFF: supervisor → hr → payroll_intake, in order, holding the subject throughout', async () => {
    const chain = await seedChainFixture({
      n: 901,
      scopeRef: 'DEPT-FLAGS-OFF',
      clientApprovalEnabled: false,
    })
    expect(chain.stations.map((s) => s.stationKind)).toEqual(['supervisor', 'hr', 'payroll_intake'])
    expect(chain.stations.map((s) => s.sequence)).toEqual([1, 2, 3])
    for (const station of chain.stations) {
      expect(station.holdsSubject).toBe(true)
      expect(station.isExternal).toBe(false)
      expect(station.gates).toEqual(['payroll', 'invoice'])
    }
  })

  it('client station: external client_rep holds the sheet and gates payroll and invoice', async () => {
    const chain = await seedChainFixture({
      n: 902,
      scopeRef: 'DEPT-FLAGS-ON',
      clientApprovalEnabled: true,
    })
    expect(chain.stations.map((s) => s.stationKind)).toEqual([
      'supervisor',
      'client_rep',
      'hr',
      'payroll_intake',
    ])
    const clientRep = chain.stations[1]!
    expect(clientRep.holdsSubject).toBe(true)
    expect(clientRep.isExternal).toBe(true)
    expect(clientRep.gates).toEqual(['payroll', 'invoice'])
    const others = [chain.stations[0]!, chain.stations[2]!, chain.stations[3]!]
    for (const station of others) {
      expect(station.holdsSubject).toBe(true)
      expect(station.isExternal).toBe(false)
      expect(station.gates).toEqual(['payroll', 'invoice'])
    }
  })
})

describe("p6 fixtures · the actors' sessions answer GET /api/auth/me with the right realm and roles", () => {
  it('the staff station actors and the employee actor are realm staff with their own role', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })

    const supervisorMe = await world.actors.supervisor.agent.get('/api/auth/me')
    expect(supervisorMe.status).toBe(200)
    expect(supervisorMe.body.realm).toBe('staff')
    expect(supervisorMe.body.roles).toContain('site_supervisor')
    expect(supervisorMe.body.role_names_ar).toContain('site_supervisor')

    const hrMe = await world.actors.hr.agent.get('/api/auth/me')
    expect(hrMe.body.realm).toBe('staff')
    expect(hrMe.body.roles).toContain('hr')
    expect(hrMe.body.role_names_ar).toContain('hr')

    const payrollMe = await world.actors.payrollAccountant.agent.get('/api/auth/me')
    expect(payrollMe.body.realm).toBe('staff')
    expect(payrollMe.body.roles).toContain('payroll_accountant')
    expect(payrollMe.body.role_names_ar).toContain('payroll_accountant')

    const employeeMe = await world.actors.employee.agent.get('/api/auth/me')
    expect(employeeMe.body.realm).toBe('staff')
    expect(employeeMe.body.roles).toContain('employee_self_service')
    expect(employeeMe.body.role_names_ar).toContain('employee_self_service')
  })

  it('the client rep is realm external with external_client_rep', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: true, records: 1 })
    const rep = world.actors.clientRep
    if (!rep) throw new Error('expected a client rep when clientApprovalEnabled')

    const repMe = await rep.agent.get('/api/auth/me')
    expect(repMe.status).toBe(200)
    expect(repMe.body.realm).toBe('external')
    expect(repMe.body.roles).toContain('external_client_rep')
    expect(repMe.body.role_names_ar).toContain('external_client_rep')
  })
})

describe('p6 fixtures · seedSubjectAtStation places a subject without going through the (nonexistent) engine', () => {
  it('sets status = in_chain and current_station_id together, satisfying the 0602 CHECK', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const record = world.records[0]!
    const station = world.chain.stations[0]!

    const before = await ownerPool().query<{ status: string; current_station_id: string | null }>(
      'SELECT status, current_station_id FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(before.rows[0]?.status).toBe('captured')
    expect(before.rows[0]?.current_station_id).toBeNull()

    const placed = await seedSubjectAtStation({ recordId: record.id, stationId: station.id })
    expect(placed.recordId).toBe(record.id)

    const after = await ownerPool().query<{
      status: string
      current_station_id: string | null
      current_station_since: string | null
    }>(
      'SELECT status, current_station_id, current_station_since FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(after.rows[0]?.status).toBe('in_chain')
    expect(after.rows[0]?.current_station_id).toBe(station.id)
    expect(after.rows[0]?.current_station_since).not.toBeNull()
  })

  it('a record naming an unknown id throws a fixture error rather than silently matching zero rows', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 1 })
    const station = world.chain.stations[0]!
    await expect(
      seedSubjectAtStation({ recordId: 'NO-SUCH-RECORD', stationId: station.id }),
    ).rejects.toThrow(/UPDATE matched 0 rows/)
  })
})
