import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'
import { seedChainFixture } from './chains.js'
import { seedChainWorld } from './subjects.js'
import { completeDepartmentDaysFixture } from '../approval/complete-sheets.js'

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
 *   asserted-and-trusted here); attendance source fields and the payable/device
 *   seconds are read back from the database, never assumed from the options
 *   object passed in.
 * - **Golden not from the SUT.** The station order, kinds and derived flags
 *   are spec §2.1/§1.1's own text and PD-457, not a value the (nonexistent)
 *   `ChainService` produced.
 * - **Approval fixtures use the engine.** The shared helper signs and completes a daily
 *   sheet, leaving a real approved fingerprint on the latest instance.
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
      payable_seconds: number
      device_seconds: number
      department_id: string
    }>(
      `SELECT payable_seconds, device_seconds, department_id
         FROM attendance_record WHERE id = ANY($1::text[]) ORDER BY entry_date`,
      [world.records.map((r) => r.id)],
    )
    expect(rows).toHaveLength(3)
    for (const row of rows) {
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

describe('p6 fixtures · the shared attendance approval fixture uses the engine', () => {
  it('signs and completes the sheet with a real approved fingerprint', async () => {
    // The engine refuses a chain whose first station is not the preparer (PD-720), so this world
    // carries the engine's minimum instead of the legacy supervisor-first default.
    const world = await seedChainWorld(app, {
      clientApprovalEnabled: false,
      records: 1,
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ],
    })
    const record = world.records[0]!
    await completeDepartmentDaysFixture({ departmentId: world.org.openDepartmentId, yearMonth: record.entryDate.slice(0, 7) })
    const { rows } = await ownerPool().query<{ state: string; approved_fingerprint: string | null }>(
      `SELECT ai.state, ai.approved_fingerprint
         FROM approval_instance ai
         JOIN daily_sheet ds ON ds.id = ai.daily_sheet_id
        WHERE ds.department_id = $1 AND ds.sheet_date = $2::date AND ai.state <> 'superseded'
        ORDER BY ai.cycle DESC LIMIT 1`,
      [world.org.openDepartmentId, record.entryDate],
    )
    expect(rows[0]).toMatchObject({ state: 'completed' })
    expect(rows[0]?.approved_fingerprint).toMatch(/^v2:[a-f0-9]{64}$/)
  })
})
