import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'
import { seedRoutingWorld, type RoutingWorld } from './fixtures.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { readClassificationCoverage, readClassificationCoverageGaps } from '../../../src/operations/classification/coverage.js'
import { closeBlockers } from '../../../src/money/payroll/close/periods.service.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { isClientFinalAttendanceDay, clientFinalAttendanceDates, clientFinalAttendanceRecordIds } from '../../../src/kernel/approval/client-final-attendance.js'
import { readAttendanceClassificationCoverage } from '../../../src/operations/attendance/grid/classification-coverage-reader.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'

const PERIOD = '2026-09'

async function finalize(world: RoutingWorld): Promise<void> {
  const sheet = world.sheets[0]!
  const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
    signed_by: null, note: null, route: [world.final.id],
  })
  expect(signed.status, signed.text).toBe(200)
  const approved = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
    subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
  })
  expect(approved.status, approved.text).toBe(200)
}

function selection(world: RoutingWorld) {
  return { contractIds: [world.contract.id], from: `${PERIOD}-01`, to: `${PERIOD}-30` }
}

async function storedClassification(world: RoutingWorld) {
  return (await ownerPool().query('SELECT * FROM day_classification WHERE attendance_record_id = $1',
    [world.records[0]!.id])).rows
}

describe('client-final payroll freshness (PD-702 / PD-631)', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('bounds final-approval predicate evaluations by distinct day keys, not attendance rows', async () => {
    const world = await seedRoutingWorld(app, [`${PERIOD}-01`, `${PERIOD}-02`], { clientFinal: true })
    const person = await seedPersonFixture({ n: 99 })
    const contract = await seedContractFixture({ n: 99, personId: person.id,
      departmentId: world.org.openDepartmentId, siteId: world.org.siteId })
    await seedAttendanceRecordFixture({ employmentContractId: contract.id,
      departmentId: world.org.openDepartmentId, entryDate: `${PERIOD}-01`,
      payableSeconds: 28_800, segmentSeconds: 28_800 })
    const db = await ownerPool().connect()
    try {
      await db.query('BEGIN')
      await db.query('CREATE TEMP SEQUENCE final_predicate_calls')
      const { rows: definitions } = await db.query<{ source: string }>(`SELECT prosrc AS source
        FROM pg_proc WHERE oid = 'public.client_final_attendance_day(text,text,date)'::regprocedure`)
      const predicate = definitions[0]!.source.trim().replace(/^SELECT\s+/i, '').replace(/;$/, '')
      // Count real evaluations without relying on noisy elapsed-time assertions.
      // Rollback restores the original function even on a failed assertion.
      await db.query(`CREATE OR REPLACE FUNCTION public.client_final_attendance_day(
        p_legal_entity_id TEXT, p_department_id TEXT, p_date DATE
      ) RETURNS BOOLEAN LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = public AS $counter$
      BEGIN
        PERFORM nextval('pg_temp.final_predicate_calls');
        RETURN (${predicate});
      END
      $counter$`)
      const { rows: coverage } = await db.query(`SELECT sum(records)::int AS records FROM
        classification_coverage($1::text[], $2::date, $3::date)`,
        [[world.contract.id, contract.id], `${PERIOD}-01`, `${PERIOD}-30`])
      expect(coverage[0].records).toBe(3)
      const { rows: calls } = await db.query(`SELECT CASE WHEN is_called THEN last_value ELSE 0 END::int AS calls
        FROM pg_temp.final_predicate_calls`)
      expect(calls[0].calls).toBeLessThanOrEqual(2)
    } finally {
      await db.query('ROLLBACK')
      db.release()
    }
  })

  it('starts payroll without an override after the effective rule version changes, preserving approved buckets', async () => {
    await seedPayrollRuleLayer()
    const world = await seedRoutingWorld(app, [`${PERIOD}-01`], { clientFinal: true })
    await finalize(world)
    const before = await storedClassification(world)
    const { rows: rules } = await ownerPool().query<RuleSpec>(`SELECT kind, targeting, priority,
      scope_level AS "scopeLevel", template_id AS "templateId", parameters FROM rule
      WHERE rule_set_id = $1 AND archived_at IS NULL ORDER BY sort_order, id`, [before[0].rule_set_id])
    await supersedeActiveSystemRuleSetFixture(rules, { version: 2, effectiveFrom: `${PERIOD}-01` })
    const period = await seedAccountingPeriodFixture({ departmentId: world.org.openDepartmentId, yearMonth: PERIOD })
    const payroll = await app.asStaffWith(['payroll.run.compute'])
    const result = await payroll.agent.post('/api/payroll/runs').set('Idempotency-Key', 'cf-version-start').send({
      accounting_period_id: period.id, version_kind: 'audit',
    })
    expect(result.status, result.text).toBe(201)
    expect(await storedClassification(world)).toEqual(before)
    const coverage = await readClassificationCoverage(selection(world))
    expect(coverage.coverage).toMatchObject({ status: 'complete', stale: 0, missing: 0, client_final_preserved: 1 })
    expect((await ownerPool().query('SELECT count(*)::int AS count FROM payslip WHERE payroll_run_id = $1',
      [result.body.run_id])).rows[0].count).toBeGreaterThan(0)
    const blockers = await closeBlockers(period.id, {
      actorId: payroll.userAccountId, actorRole: 'payroll_accountant', realm: 'staff',
      requestId: 'cf-close-read', legalEntityId: world.org.legalEntityId,
    })
    expect(blockers.items.filter(item => item.kind === 'classification_missing')).toEqual([])
  })

  it.each(['seconds', 'refresh', 'classifier'] as const)('preserves %s drift only on final days, keeping missing classifications and mutable drift blocking', async (cause) => {
    await seedPayrollRuleLayer()
    const world = await seedRoutingWorld(app, [`${PERIOD}-01`, `${PERIOD}-02`], { clientFinal: true })
    await finalize(world)
    // Historical drift / late evidence: the approved classification must still be used.
    if (cause === 'seconds') await ownerPool().query(`UPDATE day_classification SET actual_seconds = actual_seconds + 1,
      basic_seconds = basic_seconds + 1 WHERE attendance_record_id = ANY($1::text[])`, [world.records.map(r => r.id)])
    if (cause === 'classifier') await ownerPool().query(`UPDATE day_classification SET classifier_version = 0
      WHERE attendance_record_id = ANY($1::text[])`, [world.records.map(r => r.id)])
    if (cause === 'refresh') await ownerPool().query(`UPDATE rostering_projection_refresh_queue SET generation = generation + 1
      WHERE employment_contract_id = $1 AND period = $2`, [world.contract.id, PERIOD])
    const preserved = cause === 'classifier' ? 1 : 0
    expect((await readClassificationCoverage(selection(world))).coverage).toMatchObject({
      records: 2, classified: 2, missing: 0, stale: 1, client_final_preserved: preserved,
    })
    expect(await readClassificationCoverageGaps(selection(world))).toEqual([
      expect.objectContaining({ attendance_record_id: world.records[1]!.id, gap: 'stale' }),
    ])
    const ctx: ScopeContext = {
      principal: { userAccountId: world.preparer.userAccountId, realm: 'staff', roles: ['payroll_accountant'],
        permissions: [], legalEntityId: world.org.legalEntityId },
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }], asOf: `${PERIOD}-01`,
    }
    const attendance = await readAttendanceClassificationCoverage({ ...selection(world), ctx })
    expect(attendance.coverage).toMatchObject({ stale: 1, client_final_preserved: preserved })
    expect(attendance.contracts.get(world.contract.id)).toMatchObject({ stale: 1, client_final_preserved: preserved })
    const before = await storedClassification(world)
    const period = await seedAccountingPeriodFixture({ departmentId: world.org.openDepartmentId, yearMonth: PERIOD })
    const payroll = await app.asStaffWith(['payroll.run.compute'])
    // Repair only the mutable classification; the final row must keep its drift.
    await ownerPool().query(`UPDATE day_classification SET input_hash = 'cf-mutable-repair'
      WHERE attendance_record_id = $1`, [world.records[1]!.id])
    const result = await payroll.agent.post('/api/payroll/runs').set('Idempotency-Key', `cf-${cause}-start`).send({
      accounting_period_id: period.id, version_kind: 'audit',
    })
    expect(result.status, result.text).toBe(201)
    expect(await storedClassification(world)).toEqual(before)
    await ownerPool().query('DELETE FROM day_classification WHERE attendance_record_id = $1', [world.records[0]!.id])
    const rerun = await createClassificationRunner().run({ scope: 'contract', ref: world.contract.id, period: PERIOD }, {
      actorId: world.preparer.userAccountId, actorRole: 'system', realm: 'staff',
      requestId: 'cf-missing-rerun', legalEntityId: world.org.legalEntityId,
    })
    expect((await ownerPool().query('SELECT client_final_skipped FROM classification_run WHERE id = $1',
      [rerun.run_id])).rows[0].client_final_skipped).toBe(1)
    expect(await readClassificationCoverageGaps(selection(world))).toContainEqual(
      expect.objectContaining({ attendance_record_id: world.records[0]!.id, gap: 'missing' }),
    )
    expect((await readClassificationCoverage(selection(world))).coverage).toMatchObject({ missing: 1, client_final_preserved: 0 })
    const missingStart = await payroll.agent.post('/api/payroll/runs').set('Idempotency-Key', `cf-${cause}-missing`).send({
      accounting_period_id: period.id, version_kind: 'audit',
    })
    expect(missingStart.status, missingStart.text).toBe(409)
    expect(missingStart.body).toMatchObject({ code: 'ClassificationIncomplete', details: { missing: 1 } })
  })

  it('pins SQL preservation to the canonical single-day, batch-date and record predicates', async () => {
    const client = await seedRoutingWorld(app, [`${PERIOD}-01`, `${PERIOD}-02`], { clientFinal: true })
    const internal = await seedRoutingWorld(app, [`${PERIOD}-03`], { n: 2 })
    await finalize(client)
    await finalize(internal)
    await ownerPool().query(`UPDATE day_classification SET classifier_version = 0
      WHERE employment_contract_id = ANY($1::text[])`, [[client.contract.id, internal.contract.id]])
    const check = async (world: RoutingWorld, date: string, expected: boolean, departmentId = world.org.openDepartmentId) => {
      const day = { legalEntityId: world.org.legalEntityId, departmentId, date }
      const db = ownerPool()
      expect(await isClientFinalAttendanceDay(db, day)).toBe(expected)
      const sql = await db.query('SELECT public.client_final_attendance_day($1, $2, $3::date) AS final',
        [day.legalEntityId, day.departmentId, date])
      expect(sql.rows[0].final).toBe(expected)
      // Pin the materialized coverage path as well as the single-day SQL helper.
      const { rows: facts } = await db.query(`SELECT f.attendance_record_id, f.client_final_preserved
        FROM classification_coverage_facts($1::text[], $2::date, $2::date) f
        JOIN attendance_record ar ON ar.id = f.attendance_record_id
        WHERE ar.department_id = $3`, [[world.contract.id], date, departmentId])
      expect(facts.every(row => row.client_final_preserved === expected)).toBe(true)
      expect((await clientFinalAttendanceDates(db, day, [date])).has(date)).toBe(expected)
      const record = world.records.find(r => r.entryDate === date)
      if (record && departmentId === world.org.openDepartmentId) {
        expect((await clientFinalAttendanceRecordIds(db, [record.id])).has(record.id)).toBe(expected)
      }
    }
    await check(client, `${PERIOD}-01`, true)
    await check(client, `${PERIOD}-02`, false)
    await check(client, `${PERIOD}-01`, false, internal.org.openDepartmentId)
    await check(client, `${PERIOD}-30`, false)
    await check(internal, `${PERIOD}-03`, false)
    // A newer superseded attempt must not hide a completed client cycle.
    await ownerPool().query(`INSERT INTO approval_instance
      (id, legal_entity_id, daily_sheet_id, chain_id, cycle, state, submitted_fingerprint, started_by)
      SELECT id || '-superseded', legal_entity_id, daily_sheet_id, chain_id, cycle + 1,
             'superseded', submitted_fingerprint, started_by FROM approval_instance
      WHERE daily_sheet_id = $1 AND state = 'completed'`, [client.sheets[0]!.id])
    await check(client, `${PERIOD}-01`, true)
    // A latest live cycle without completed approval is not client-final.
    await ownerPool().query(`UPDATE approval_instance SET state = 'superseded'
      WHERE daily_sheet_id = $1 AND state = 'completed'`, [client.sheets[0]!.id])
    await ownerPool().query(`UPDATE approval_instance SET state = 'at_station', current_station_id = $2
      WHERE daily_sheet_id = $1 AND cycle = 2`, [client.sheets[0]!.id, client.final.id])
    await check(client, `${PERIOD}-01`, false)
  })
})
