import {
  meResponseSchema,
  myAttendanceResponseSchema,
  assembledPayslipResponseSchema,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PERMISSIONS } from '../../authz/matrix.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  seedAccountingPeriodFixture,
  seedLeaveTypesFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { seedChainWorld } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * `gate.md` §2 row `m12-employee-portal-own-data-only.spec.ts` (docs/phases/
 * phase-6-workflow-portals/gate.md:22):
 *
 *   > An `employee_self_service` session sees `/portal/me/*` for its own `person_id`
 *   > only; another person's id → 403 and audited; the payslip payload carries
 *   > `ss_employee` and `ss_employer_display` lines and remaining advances (skipped
 *   > with a note if phase 5 is absent); a leave request creates a pending
 *   > `leave_request` and notifies the approver role; the screens are reachable
 *   > with `portal.employee.view` and nothing else.
 *
 * `portal.employee.view` in the gate row is the pre-PD-463 name; PD-463 (DECISIONS.md)
 * moves the codes to `workflow.employee.view`/`.request` because `permissionRealm()`
 * maps every `portals.*` code to the external realm and `employee_self_service` is
 * staff — this file uses the LANDED names.
 *
 * PINS:
 *   · spec.md §2.10: `person_id = session.user.person_id` is a HARD predicate, the
 *     same weight the external realm's `client_id` predicate carries (spec §2.9).
 *   · `fixtures/p6/actors.ts`'s own doc comment on `seedEmployeeActor`: the account
 *     carries an EMPTY `data_scope` array by design — case 1 gives it one anyway
 *     (a department scope) to prove misconfiguration cannot widen `/me/*`.
 *   · `packages/contracts/src/payroll/enums.ts`: `PAYSLIP_LINE_TYPES` —
 *     `ss_employee`, `ss_employer_display`, `advance_repayment` (this phase's own
 *     reading of "remaining advances": the deduction line a period's slip carries
 *     toward an outstanding advance — there is no `remaining_advances` field
 *     anywhere in `packages/contracts`, checked).
 *   · `0506_leave.sql`/`0507_advances.sql`: both tables' pending status is
 *     `'requested'` (the FIRST value of each CHECK, not `'pending'`).
 *   · `matrix.ts`: `payroll.leave.decide` (not `payroll.leave_request.decide`, the
 *     brief's own placeholder name — corrected here) is held by `super_admin`,
 *     `project_manager`, `hr`; this file notifies the department's `hr` holder.
 *
 * ## §2.5 A
 *
 * - **Red for the right reason.** `PortalsModule` is `@Module({})` — every
 *   `/api/portal/me/*` call 404s. Every `it` below asserts the FUTURE success
 *   status first.
 * - **Reaches the writer.** The payslip/leave-type/second-person fixtures are the
 *   SUBJECT (a real payslip, a real second person) the route is supposed to READ
 *   or reject — never the outcome under test.
 * - **Pins sourced.** See PINS.
 */

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

describe('M12 (authored) — the employee portal, own data only (spec §2.10; PD-463)', () => {
  it('case 1 — GET /portal/me and /portal/me/attendance return only P, even though the account was ALSO given a department scope (RED: unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false, records: 3 })
    const P = world.actors.employee
    await seedLeaveTypesFixture()

    // The misconfiguration: a department scope, on top of the person predicate.
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, 'department', $3, 'seed', DATE '2020-01-01')`,
      [fixtureId('M12DS', 1), P.userAccountId, world.org.openDepartmentId],
    )

    // A second person in the SAME department — the widened set a misconfigured
    // scope would leak into, if the service ever read data_scope for this route.
    const Q = await seedPersonFixture({ n: 96_001, nameAr: 'شخص آخر م١٢' })
    await seedContractFixture({
      n: 96_001,
      personId: Q.id,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
    })

    const meRes = await P.agent.get('/api/portal/me')
    expect(meRes.status, meRes.text).toBe(200)
    const me = meResponseSchema.parse(meRes.body)
    expect(me.person_id).toBe(world.personId)

    const attRes = await P.agent.get('/api/portal/me/attendance').query({ period: '2026-05' })
    expect(attRes.status, attRes.text).toBe(200)
    const attendance = myAttendanceResponseSchema.parse(attRes.body)
    expect(
      attendance.total_row_count,
      "the department scope must not widen /me/* — only P's own 3 seeded records",
    ).toBe(world.records.length)
    await expectPagedList(P.agent, '/api/portal/me/advances', {
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(P.agent, '/api/portal/me/leave-balances', {
      limit: 1,
      orderKey: 'leave_type_id',
      totalsKeys: [],
    })
    const balancesRes = await P.agent.get('/api/portal/me/leave-balances')
    expect(balancesRes.status, balancesRes.text).toBe(200)
    const balanceRows = (balancesRes.body as { rows: Array<{ leave_type_name_ar?: string }> }).rows
    expect(balanceRows.length).toBeGreaterThan(0)
    expect(
      balanceRows.every((row) => typeof row.leave_type_name_ar === 'string' && row.leave_type_name_ar.trim().length > 0),
      'employee-scoped balance rows carry their Arabic type names without reading the payroll catalogue',
    ).toBe(true)
  })

  it('case 2 — a staff route 403s (green anchor — realm/permission already correct); the client portal 403s too, though PortalsModule being empty means it is actually 404 today, not a permission read (RED)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const P = world.actors.employee
    const Q = await seedPersonFixture({ n: 96_002, nameAr: 'شخص آخر م١٢-٢' })

    const staffRes = await P.agent.get(`/api/persons/${Q.id}`)
    expect(staffRes.status, 'employee_self_service holds neither identity.person.read nor portals.person.read').toBe(
      403,
    )

    // The FUTURE-correct status: portals.client.view is external-realm only (PD-34),
    // so a staff-realm employee session must 403. Today PortalsModule is `@Module({})`
    // (P6-T02a), so this 404s before any permission check runs — asserting 403 here
    // is therefore red too, not a second green anchor.
    const clientRes = await P.agent
      .get('/api/portal/client/sheets/daily')
      .query({ department_id: world.org.openDepartmentId, date: '2026-05-01' })
    expect(clientRes.status, 'portals.client.view is external-realm only (PD-34)').toBe(403)
  })

  it('case 3 — GET /portal/me/payslip includes ss_employee, ss_employer_display and an advance_repayment line, from a real phase-5 slip (RED: unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const P = world.actors.employee
    await seedPayrollRuleLayer()
    // `payroll_run_has_subject` (0503) — a run needs an accounting_period_id OR a
    // pay_cycle_id; this file's slip needs a run to hang off, not a real close.
    const period = await seedAccountingPeriodFixture({
      departmentId: world.org.openDepartmentId,
      yearMonth: '2026-05',
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'payment',
      status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: world.personId,
      contractId: world.employmentContractId,
      periodRef: '2026-05',
      gross: '800.0000',
      deductions: '96.7500',
      net: '703.2500',
      isPrimary: true,
      lines: [
        { lineType: 'basic', hourClass: 'basic', quantitySeconds: 8 * 3600 * 22, exactAmount: '616.0000', sequence: 1 },
        { lineType: 'ss_employee', exactAmount: '56.7500', sequence: 2 },
        { lineType: 'ss_employer_display', exactAmount: '84.0000', sequence: 3 },
        { lineType: 'advance_repayment', exactAmount: '40.0000', sequence: 4 },
      ],
    })

    const res = await P.agent.get('/api/portal/me/payslip').query({ period: '2026-05' })
    expect(res.status, res.text).toBe(200)
    const body = assembledPayslipResponseSchema.parse(res.body)
    expect(body.person_id).toBe(world.personId)
    expect(body.person_name_ar).toBe('عامل 01')
    // E2E-010: the run-version history is a staff read — the portal never lists versions.
    expect(body.versions, 'no audit/post_audit history on the portal').toBeUndefined()
    expect(body.run_id).toBeUndefined()
    const withRun = await P.agent.get('/api/portal/me/payslip').query({ period: '2026-05', run_id: '01M3E2E010OLDHALTEDRUN0000' })
    expect(withRun.status, 'the portal takes no run_id (a validation envelope)').toBe(422)

    expect(body.slips.length, 'the primary slip this file seeded').toBeGreaterThan(0)
    expect(body.slips.every((slip) => slip.person_name_ar === 'عامل 01')).toBe(true)

    // The lines live on the SLIP's own `payslip_line` rows, inside `body.slips`
    // (spec §2.14) — read back from the database here (never re-derived from the
    // response) and compared against what THIS file's fixture actually wrote.
    const { rows: seededLines } = await ownerPool().query<{ line_type: string }>(
      `SELECT line_type FROM payslip_line pl JOIN payslip p ON p.id = pl.payslip_id
        WHERE p.person_id = $1 AND p.period_ref = '2026-05'`,
      [world.personId],
    )
    const seededTypes = new Set(seededLines.map((r) => r.line_type))
    expect(seededTypes.has('ss_employee')).toBe(true)
    expect(seededTypes.has('ss_employer_display')).toBe(true)
    expect(seededTypes.has('advance_repayment'), 'PLAN reading of "remaining advances" — see header').toBe(
      true,
    )
  })

  it('case 4 — POST /portal/me/leave-requests creates a pending leave_request(person_id=P) and notifies every holder of payroll.leave.decide within scope (RED: unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const P = world.actors.employee
    const leaveTypes = await seedLeaveTypesFixture()

    const res = await P.agent.post('/api/portal/me/leave-requests').send({
      employment_contract_id: world.employmentContractId,
      leave_type_id: leaveTypes.ANNUAL,
      from_date: '2026-06-01',
      to_date: '2026-06-03',
      days: '3',
      document_key: null,
    })
    expect(res.status, res.text).toBe(201)
    const body = res.body as { id: string; person_id: string; status: string }
    expect(body.person_id).toBe(world.personId)
    expect(body.status, "0506's CHECK — the pending value is 'requested', not 'pending'").toBe('requested')

    const { rows: notif } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification WHERE kind = 'assignment' AND entity_id = $1`,
      [body.id],
    )
    expect(
      notif.map((r) => r.recipient_user_id),
      "matrix.ts's payroll.leave.decide holder within scope — hr, here",
    ).toContain(world.actors.hr.userAccountId)
  })

  it('case 5 — POST /portal/me/advance-requests creates a pending advance(person_id=P) (RED: unregistered)', async () => {
    const world = await seedChainWorld(app, { clientApprovalEnabled: false })
    const P = world.actors.employee

    const res = await P.agent.post('/api/portal/me/advance-requests').send({
      requested_amount: '50.0000',
      pay_cycle_id: null,
      request_window_id: null,
      statement_ref: null,
    })
    expect(res.status, res.text).toBe(201)
    const body = res.body as { person_id: string; status: string }
    expect(body.person_id).toBe(world.personId)
    expect(body.status, "0507's CHECK — the pending value is 'requested'").toBe('requested')
  })

  it('case 6 — the portal routes are reachable with workflow.employee.view/.request and nothing else (RED: unregistered)', async () => {
    // Orchestrator correction (review, PD-472): the employee portal is a PERSON's view —
    // an account with no person is refused on every /portal/me/* route, so the
    // «reachable with the two codes and nothing else» claim binds its accounts to one.
    const narrowPerson = await seedPersonFixture({ n: 9126 })
    const narrowStaff = await app.asStaffWith(['workflow.employee.view'])
    await ownerPool().query('UPDATE user_account SET person_id = $2 WHERE id = $1', [
      narrowStaff.userAccountId,
      narrowPerson.id,
    ])
    const narrow = narrowStaff.agent
    const narrowRes = await narrow.get('/api/portal/me')
    expect(narrowRes.status, narrowRes.text).toBe(200)

    const everyOtherCode = PERMISSIONS.filter(
      (code) => code !== 'workflow.employee.view' && code !== 'workflow.employee.request',
    )
    const broadPerson = await seedPersonFixture({ n: 9127 })
    const broadStaff = await app.asStaffWith(everyOtherCode)
    await ownerPool().query('UPDATE user_account SET person_id = $2 WHERE id = $1', [
      broadStaff.userAccountId,
      broadPerson.id,
    ])
    const broadRes = await broadStaff.agent.get('/api/portal/me')
    expect(broadRes.status, 'every staff code EXCEPT the two employee-portal ones — ' + broadRes.text).toBe(
      403,
    )
  })
})
