import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAttributionService } from '../../../src/operations/attendance/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import {
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
} from '../../fixtures/p3/index.js'
import {
  P5_PERIOD_JULY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const FRIDAY = '2026-07-03'
const NEW_CODE = 'C07'
const REASON = 'تصحيح رمز العمل المعتمد على الجهاز بعد مراجعة سجل الموقع'

const PAYROLL_CTX = (actorId: string) => ({
  actorId,
  actorRole: 'hr',
  realm: 'staff' as const,
  requestId: 'g62-device-work-code-correction',
})

describe('G-62 · audited device work-code correction', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  async function ambiguousFridayPair() {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ nameAr: 'عامل اختبار تصحيح الرمز' })
    const target = await seedContractFixture({
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      effectiveFrom: '2026-01-01',
    })
    const other = await seedContractFixture({
      n: 2,
      personId: person.id,
      siteId: org.siteId,
      departmentId: null,
      jobTitleId: lookups.jobTitleIds[1],
      effectiveFrom: '2026-01-01',
    })
    const pair = await seedFridayPunchPair(org.siteId, person.id)
    return { org, lookups, person, target, other, pair }
  }

  async function seedFridayPunchPair(siteId: string, personId: string) {
    const batch = await seedImportBatchFixture({ siteId })
    const inAt = `${FRIDAY}T07:00:00+03:00`
    const outAt = `${FRIDAY}T15:00:00+03:00`
    const { events } = await seedPunchEventsFixture(batch.id, [
      {
        deviceSerial: 'G62-WCODE-DEVICE',
        rawBadge: 'G62-WCODE-BADGE',
        punchedAt: inAt,
        punchState: 'check_in',
        workCode: NEW_CODE,
        personId,
        resolutionStatus: 'resolved',
        entryDateProvisional: FRIDAY,
      },
      {
        deviceSerial: 'G62-WCODE-DEVICE',
        rawBadge: 'G62-WCODE-BADGE',
        punchedAt: outAt,
        punchState: 'check_out',
        personId,
        resolutionStatus: 'resolved',
        entryDateProvisional: FRIDAY,
      },
    ], { deviceSiteId: siteId })
    const [inPunch, outPunch] = events
    if (!inPunch || !outPunch) throw new Error('expected the Friday in/out punches')
    const pair = await seedPunchPairFixture({
      inEventId: inPunch.id,
      inEventPunchedAt: inPunch.punchedAt,
      outEventId: outPunch.id,
      outEventPunchedAt: outPunch.punchedAt,
      inAt,
      outAt,
      entryDate: FRIDAY,
      personId,
      importBatchId: batch.id,
    })
    return pair
  }

  it('audits old/new code, actor, time and reason on the same contract and exposes readable history', async () => {
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      workedDays: [1],
      classify: false,
    })
    const { agent, userAccountId } = await app.asStaff()
    const response = await agent
      .post(`/api/contracts/${month.contract.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: `  ${REASON}  ` })

    expect(response.status, response.text).toBe(201)
    expect(response.body).toMatchObject({
      kind: 'device_work_code_correction',
      before: { id: month.contract.id, device_work_code: null },
      corrected: { id: month.contract.id, device_work_code: NEW_CODE },
    })
    const stored = await ownerPool().query<{
      id: string
      device_work_code: string | null
      effective_from: string
      effective_to: string | null
      pay_rate: string
    }>(
      `SELECT id, device_work_code, effective_from::text AS effective_from,
              effective_to::text AS effective_to, pay_rate::text AS pay_rate
         FROM employment_contract WHERE id = $1`,
      [month.contract.id],
    )
    expect(stored.rows).toEqual([{
      id: month.contract.id,
      device_work_code: NEW_CODE,
      effective_from: month.contract.effectiveFrom,
      effective_to: month.contract.effectiveTo,
      pay_rate: month.contract.payRate,
    }])
    const audit = await ownerPool().query<{
      actor_id: string
      reason: string
      before_code: string | null
      after_code: string | null
      at: string
    }>(
      `SELECT actor_id, reason, before->>'device_work_code' AS before_code,
              after->>'device_work_code' AS after_code, at::text AS at
         FROM audit_event
        WHERE entity_type = 'employment_contract' AND entity_id = $1
          AND reason LIKE 'تصحيح رمز العمل على الجهاز:%'`,
      [month.contract.id],
    )
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]).toMatchObject({
      actor_id: userAccountId,
      reason: `تصحيح رمز العمل على الجهاز: ${REASON}`,
      before_code: null,
      after_code: NEW_CODE,
    })
    expect(audit.rows[0]?.at).toBeTruthy()

    const history = await agent.get(`/api/contracts/${month.contract.id}/device-work-code-history`)
    expect(history.status, history.text).toBe(200)
    expect(history.body.rows).toEqual([
      expect.objectContaining({
        previous_code: null,
        new_code: NEW_CODE,
        actor_id: userAccountId,
        reason: REASON,
      }),
    ])
  })

  it('requires a trimmed, non-empty Arabic reason', async () => {
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      workedDays: [],
      classify: false,
    })
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/contracts/${month.contract.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: '   ' })

    expect(response.status).toBe(422)
    expect(response.text).toContain('سبب')
    const stored = await ownerPool().query<{ device_work_code: string | null }>(
      'SELECT device_work_code FROM employment_contract WHERE id = $1',
      [month.contract.id],
    )
    expect(stored.rows[0]?.device_work_code).toBeNull()
  })

  it('leaves closed-month attendance and payroll lines byte-equal', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      workedDays: [1],
    })
    await seedContractFixture({
      personId: month.person.id,
      siteId: month.org.siteId,
      departmentId: null,
      jobTitleId: month.lookups.jobTitleIds[1],
      effectiveFrom: '2026-01-01',
    })
    const protectedPair = await seedFridayPunchPair(month.org.siteId, month.person.id)
    expect((await createAttributionService().attribute(protectedPair.id)).outcome).toBe('ambiguous')
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_JULY,
    })
    const computedBy = await app.asStaff()
    const proposedBy = await app.asStaff()
    const approvedBy = await app.asStaff()
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      PAYROLL_CTX(computedBy.userAccountId),
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2',
      [run.run_id, month.contract.id],
    )
    expect(slips).toHaveLength(1)
    const linesBefore = await payslipLines(slips[0]!.id)
    await ownerPool().query(
      `UPDATE accounting_period
          SET status = 'closed', proposed_by = $2, approved_by = $3,
              proposed_at = now(), approved_at = now(), closed_at = now(), snapshot_run_id = $4
        WHERE id = $1`,
      [period.id, proposedBy.userAccountId, approvedBy.userAccountId, run.run_id],
    )
    const attendanceBefore = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(ar)::text AS row FROM attendance_record ar
        WHERE employment_contract_id = $1 AND entry_date >= $2::date
          AND entry_date < ($2::date + interval '1 month') ORDER BY id`,
      [month.contract.id, `${P5_PERIOD_JULY}-01`],
    )
    const { agent } = await app.asStaff()
    const correction = await agent
      .post(`/api/contracts/${month.contract.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: REASON })
    expect(correction.status, correction.text).toBe(201)
    expect(correction.body.reprocessing).toMatchObject({
      candidates: 1,
      attributed: 0,
      protected: 1,
    })
    const pairAfter = await ownerPool().query<{ employment_contract_id: string | null }>(
      'SELECT employment_contract_id FROM punch_pair WHERE id = $1',
      [protectedPair.id],
    )
    expect(pairAfter.rows[0]?.employment_contract_id).toBeNull()
    const attendanceAfter = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(ar)::text AS row FROM attendance_record ar
        WHERE employment_contract_id = $1 AND entry_date >= $2::date
          AND entry_date < ($2::date + interval '1 month') ORDER BY id`,
      [month.contract.id, `${P5_PERIOD_JULY}-01`],
    )
    expect(attendanceAfter.rows).toEqual(attendanceBefore.rows)
    expect(await payslipLines(slips[0]!.id)).toEqual(linesBefore)
  })

  it('leaves attendance and payroll lines unchanged when payroll is frozen in an open month', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      workedDays: [1],
    })
    await seedContractFixture({
      personId: month.person.id,
      siteId: month.org.siteId,
      departmentId: null,
      jobTitleId: month.lookups.jobTitleIds[1],
      effectiveFrom: '2026-01-01',
    })
    const protectedPair = await seedFridayPunchPair(month.org.siteId, month.person.id)
    expect((await createAttributionService().attribute(protectedPair.id)).outcome).toBe('ambiguous')
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_JULY,
    })
    const computedBy = await app.asStaff()
    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      PAYROLL_CTX(computedBy.userAccountId),
    )
    await ownerPool().query(
      `UPDATE payroll_run SET status = 'frozen', frozen = true WHERE id = $1`,
      [run.run_id],
    )
    const { rows: slips } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2',
      [run.run_id, month.contract.id],
    )
    expect(slips).toHaveLength(1)
    const linesBefore = await payslipLines(slips[0]!.id)
    const attendanceBefore = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(ar)::text AS row FROM attendance_record ar
        WHERE employment_contract_id = $1 AND entry_date >= $2::date
          AND entry_date < ($2::date + interval '1 month') ORDER BY id`,
      [month.contract.id, `${P5_PERIOD_JULY}-01`],
    )

    const { agent } = await app.asStaff()
    const correction = await agent
      .post(`/api/contracts/${month.contract.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: REASON })
    expect(correction.status, correction.text).toBe(201)
    expect(correction.body.reprocessing).toMatchObject({
      candidates: 1,
      attributed: 0,
      protected: 1,
    })
    const pairAfter = await ownerPool().query<{ employment_contract_id: string | null }>(
      'SELECT employment_contract_id FROM punch_pair WHERE id = $1',
      [protectedPair.id],
    )
    expect(pairAfter.rows[0]?.employment_contract_id).toBeNull()
    const attendanceAfter = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(ar)::text AS row FROM attendance_record ar
        WHERE employment_contract_id = $1 AND entry_date >= $2::date
          AND entry_date < ($2::date + interval '1 month') ORDER BY id`,
      [month.contract.id, `${P5_PERIOD_JULY}-01`],
    )
    expect(attendanceAfter.rows).toEqual(attendanceBefore.rows)
    expect(await payslipLines(slips[0]!.id)).toEqual(linesBefore)
  })

  it('re-runs an open Friday double-shift pair through work-code step 1', async () => {
    const world = await ambiguousFridayPair()
    const before = await createAttributionService().attribute(world.pair.id)
    expect(before.outcome).toBe('ambiguous')

    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/contracts/${world.target.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: REASON })
    expect(response.status, response.text).toBe(201)
    expect(response.body.reprocessing).toMatchObject({
      candidates: 1,
      attributed: 1,
      attributed_by_step: { work_code: 1 },
      protected: 0,
    })

    const pair = await ownerPool().query<{ employment_contract_id: string | null }>(
      'SELECT employment_contract_id FROM punch_pair WHERE id = $1',
      [world.pair.id],
    )
    expect(pair.rows[0]?.employment_contract_id).toBe(world.target.id)
    const record = await ownerPool().query<{ employment_contract_id: string }>(
      `SELECT employment_contract_id FROM attendance_record
        WHERE person_id = $1 AND entry_date = $2::date AND employment_contract_id = $3`,
      [world.person.id, FRIDAY, world.target.id],
    )
    expect(record.rows[0]?.employment_contract_id).toBe(world.target.id)
    expect(world.other.id).not.toBe(world.target.id)
  })

  it('invalidates an open approved sheet before re-attribution or leaves a client-final sheet untouched', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      workedDays: [3],
      acceptOutOfRosterDays: [3],
    })
    const other = await seedContractFixture({
      n: 2,
      personId: month.person.id,
      siteId: month.org.siteId,
      departmentId: null,
      jobTitleId: month.lookups.jobTitleIds[1],
      effectiveFrom: '2026-01-01',
    })
    const pair = await seedFridayPunchPair(month.org.siteId, month.person.id)
    expect((await createAttributionService().attribute(pair.id)).outcome).toBe('ambiguous')
    const attendanceBefore = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(ar)::text AS row FROM attendance_record ar
        WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
      [month.person.id, month.contract.id, FRIDAY],
    )
    expect(attendanceBefore.rows).toHaveLength(1)
    const sheetBefore = await ownerPool().query<{ sheet_id: string; instance_id: string; state: string; cycle: number }>(
      `SELECT ds.id AS sheet_id, ai.id AS instance_id, ai.state, ai.cycle
         FROM daily_sheet ds JOIN approval_instance ai
           ON ai.daily_sheet_id = ds.id AND ai.legal_entity_id = ds.legal_entity_id
        WHERE ds.legal_entity_id = $1 AND ds.department_id = $2 AND ds.sheet_date = $3::date
        ORDER BY ai.cycle DESC LIMIT 1`,
      [month.org.legalEntityId, month.department.id, FRIDAY],
    )
    expect(sheetBefore.rows[0]?.state).toBe('completed')

    const { agent } = await app.asStaff()
    const correction = await agent
      .post(`/api/contracts/${month.contract.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: REASON })
    expect(correction.status, correction.text).toBe(201)
    expect(correction.body.reprocessing.candidates).toBe(1)

    const pairAfter = await ownerPool().query<{ employment_contract_id: string | null }>(
      'SELECT employment_contract_id FROM punch_pair WHERE id = $1',
      [pair.id],
    )
    const attendanceAfter = await ownerPool().query<{ row: string }>(
      `SELECT to_jsonb(ar)::text AS row FROM attendance_record ar
        WHERE person_id = $1 AND employment_contract_id = $2 AND entry_date = $3::date`,
      [month.person.id, month.contract.id, FRIDAY],
    )
    const sheetAfter = await ownerPool().query<{ instance_id: string; state: string; cycle: number }>(
      `SELECT ai.id AS instance_id, ai.state, ai.cycle
         FROM daily_sheet ds JOIN approval_instance ai
           ON ai.daily_sheet_id = ds.id AND ai.legal_entity_id = ds.legal_entity_id
        WHERE ds.legal_entity_id = $1 AND ds.department_id = $2 AND ds.sheet_date = $3::date
        ORDER BY ai.cycle DESC LIMIT 1`,
      [month.org.legalEntityId, month.department.id, FRIDAY],
    )

    if (correction.body.reprocessing.attributed === 1) {
      expect(correction.body.reprocessing.attributed_by_step).toMatchObject({ work_code: 1 })
      expect(pairAfter.rows[0]?.employment_contract_id).toBe(month.contract.id)
      expect(sheetAfter.rows[0]).toMatchObject({ state: 'returned', cycle: sheetBefore.rows[0]!.cycle + 1 })
      const prior = await ownerPool().query<{ state: string }>(
        'SELECT state FROM approval_instance WHERE id = $1',
        [sheetBefore.rows[0]!.instance_id],
      )
      expect(prior.rows[0]?.state).toBe('superseded')
    } else {
      expect(correction.body.reprocessing.protected).toBe(1)
      expect(pairAfter.rows[0]?.employment_contract_id).toBeNull()
      expect(attendanceAfter.rows).toEqual(attendanceBefore.rows)
      expect(sheetAfter.rows[0]).toMatchObject({ state: 'completed', cycle: sheetBefore.rows[0]!.cycle })
    }
    expect(other.id).not.toBe(month.contract.id)
  })

  it('refuses a conflicting code on another active contract with an Arabic field error', async () => {
    const world = await ambiguousFridayPair()
    await ownerPool().query(
      'UPDATE employment_contract SET device_work_code = $2 WHERE id = $1',
      [world.other.id, NEW_CODE],
    )
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/contracts/${world.target.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: REASON })

    expect(response.status).toBe(422)
    expect(response.text).toContain('مستخدم في عقد آخر ساري لنفس الشخص')
    const stored = await ownerPool().query<{ device_work_code: string | null }>(
      'SELECT device_work_code FROM employment_contract WHERE id = $1',
      [world.target.id],
    )
    expect(stored.rows[0]?.device_work_code).toBeNull()
  })

  it('refuses a conflicting work code on an ordinary dated amendment', async () => {
    const world = await ambiguousFridayPair()
    await ownerPool().query(
      'UPDATE employment_contract SET device_work_code = $2 WHERE id = $1',
      [world.other.id, NEW_CODE],
    )
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/contracts/${world.target.id}/amend`)
      .send({
        effective_from: '2026-07-01',
        changes: { device_work_code: NEW_CODE },
        reason: REASON,
      })

    expect(response.status).toBe(422)
    expect(response.text).toContain('مستخدم في عقد آخر ساري لنفس الشخص')
    const contracts = await ownerPool().query<{ id: string; device_work_code: string | null }>(
      'SELECT id, device_work_code FROM employment_contract WHERE person_id = $1 ORDER BY effective_from',
      [world.person.id],
    )
    expect(contracts.rows).toHaveLength(2)
    expect(contracts.rows.find((contract) => contract.id === world.target.id)?.device_work_code).toBeNull()
  })

  it('refuses correction without identity.contract.amend', async () => {
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '25.0000',
      workedDays: [],
      classify: false,
    })
    const { agent } = await app.asStaffWith([])
    const response = await agent
      .post(`/api/contracts/${month.contract.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: REASON })

    expect(response.status).toBe(403)
    const stored = await ownerPool().query<{ device_work_code: string | null }>(
      'SELECT device_work_code FROM employment_contract WHERE id = $1',
      [month.contract.id],
    )
    expect(stored.rows[0]?.device_work_code).toBeNull()
  })

  it('allows a work code already used by another person at the same site on contract creation', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const existingPerson = await seedPersonFixture({ n: 91 })
    await seedContractFixture({
      personId: existingPerson.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      deviceWorkCode: NEW_CODE,
    })
    const newPerson = await seedPersonFixture({ n: 92 })
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/persons/${newPerson.id}/contracts`).send({
      site_id: org.siteId,
      department_id: org.openDepartmentId,
      work_package_id: org.workPackageId,
      job_title_id: lookups.jobTitleIds[1],
      grade_id: lookups.gradeIds[1],
      attendance_type: 'يوميات',
      effective_from: '2026-01-01',
      pay_rate_kind: 'daily',
      pay_rate: '25.0000',
      overtime_eligible: true,
      is_primary: false,
      device_work_code: NEW_CODE,
    })

    expect(response.status, response.text).toBe(201)
    const created = await ownerPool().query<{ device_work_code: string | null }>(
      'SELECT device_work_code FROM employment_contract WHERE person_id = $1',
      [newPerson.id],
    )
    expect(created.rows[0]?.device_work_code).toBe(NEW_CODE)
  })

  it('refuses the same work code on overlapping contracts for the same person at creation', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 93 })
    await seedContractFixture({
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      deviceWorkCode: NEW_CODE,
    })
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/persons/${person.id}/contracts`).send({
      site_id: org.siteId,
      department_id: org.openDepartmentId,
      work_package_id: org.workPackageId,
      job_title_id: lookups.jobTitleIds[1],
      grade_id: lookups.gradeIds[1],
      attendance_type: 'يوميات',
      effective_from: '2026-01-01',
      pay_rate_kind: 'daily',
      pay_rate: '25.0000',
      overtime_eligible: true,
      is_primary: false,
      device_work_code: NEW_CODE,
    })

    expect(response.status).toBe(422)
    expect(response.text).toContain('مستخدم في عقد آخر ساري لنفس الشخص')
  })

  it('allows correction when another person at the same site already has that code', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const targetPerson = await seedPersonFixture({ n: 94 })
    const target = await seedContractFixture({
      n: 98,
      personId: targetPerson.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      effectiveFrom: '2026-01-01',
    })
    const crewPerson = await seedPersonFixture({ n: 95 })
    await seedContractFixture({
      n: 99,
      personId: crewPerson.id,
      siteId: org.siteId,
      departmentId: null,
      jobTitleId: lookups.jobTitleIds[1],
      effectiveFrom: '2026-01-01',
      deviceWorkCode: NEW_CODE,
    })

    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/contracts/${target.id}/device-work-code/correct`)
      .send({ device_work_code: NEW_CODE, reason: REASON })

    expect(response.status, response.text).toBe(201)
    const stored = await ownerPool().query<{ device_work_code: string | null }>(
      'SELECT device_work_code FROM employment_contract WHERE id = $1',
      [target.id],
    )
    expect(stored.rows[0]?.device_work_code).toBe(NEW_CODE)
  })

  it('allows a dated amendment to use a code already held by another person at the same site', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const targetPerson = await seedPersonFixture({ n: 96 })
    const target = await seedContractFixture({
      n: 100,
      personId: targetPerson.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      effectiveFrom: '2026-01-01',
    })
    const crewPerson = await seedPersonFixture({ n: 97 })
    await seedContractFixture({
      n: 101,
      personId: crewPerson.id,
      siteId: org.siteId,
      departmentId: null,
      jobTitleId: lookups.jobTitleIds[1],
      effectiveFrom: '2026-01-01',
      deviceWorkCode: NEW_CODE,
    })

    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/contracts/${target.id}/amend`).send({
      effective_from: '2026-07-01',
      changes: { device_work_code: NEW_CODE },
      reason: REASON,
    })

    expect(response.status, response.text).toBe(201)
    const successor = await ownerPool().query<{ device_work_code: string | null }>(
      `SELECT device_work_code FROM employment_contract
        WHERE person_id = $1 AND effective_from = '2026-07-01'::date`,
      [targetPerson.id],
    )
    expect(successor.rows[0]?.device_work_code).toBe(NEW_CODE)
  })
})
