import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAssignmentFixture, seedPatternFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { createAssignmentService } from '../../../src/operations/rostering/index.js'
import { sweepClassificationCoverageGaps } from '../../../src/operations/classification/coverage-reconcile.js'

const CLOSED_MONTH = '2026-08'
const OPEN_MONTH = '2026-09'
const EIGHT_HOURS = 8 * 60 * 60

async function seedContract(n: number, departmentId?: string) {
  const org = await seedOrgFixture({ n })
  const person = await seedPersonFixture({ n, nameAr: `عامل حراسة التصنيف ${n}` })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: departmentId ?? org.openDepartmentId,
    effectiveFrom: '2026-01-01',
  })
  return { org, person, contract }
}

async function insertClassification(
  recordId: string,
  contractId: string,
  personId: string,
  entryDate: string,
  ruleSetId: string,
  ruleSetVersion: number,
  runId: string,
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO day_classification
       (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
        roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
        rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
        unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
        rule_set_version, classifier_version, trace_id, classification_source, standard_day_applied,
        qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
        computed_by_run_id)
     VALUES ('DC-REVIEW-' || $1, default_legal_entity_id(), $1, $2, $3, $4::date, 28800, 'work',
             28800, 28800, 0, 0, 0, 0, 0, 0, false, NULL, $5, $6,
             public.classifier_version(), NULL, 'roster_comparison', false, true, '{}'::jsonb,
             NULL, 'review-' || $1, $7)`,
    [recordId, contractId, personId, entryDate, ruleSetId, ruleSetVersion, runId],
  )
}

async function seedRun(ruleSetId: string, period: string, personId: string): Promise<string> {
  const runId = `CRUN-REVIEW-${ulid()}`
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ($1, default_legal_entity_id(), 'person', $2, $3, 'manual', 'running', $4)`,
    [runId, personId, period, ruleSetId],
  )
  return runId
}

async function seedClosedClassificationWorld(n: number) {
  const closed = await seedContract(n)
  const open = await seedContract(n + 1)
  const record = await seedAttendanceRecordFixture({
    employmentContractId: closed.contract.id,
    departmentId: closed.org.openDepartmentId,
    entryDate: `${CLOSED_MONTH}-10`,
    deviceSeconds: EIGHT_HOURS,
    payableSeconds: 0,
  })
  const ruleSetId = `RS-REVIEW-${ulid()}`
  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ($1, default_legal_entity_id(), 'review guard fixture', 'system', 'draft', 1, 'fixture')`,
    [ruleSetId],
  )
  const runId = await seedRun(ruleSetId, CLOSED_MONTH, closed.person.id)
  await insertClassification(
    record.id, closed.contract.id, closed.person.id, `${CLOSED_MONTH}-10`, ruleSetId, 1, runId,
  )
  await seedAccountingPeriodFixture({
    departmentId: closed.org.openDepartmentId,
    yearMonth: CLOSED_MONTH,
    status: 'closed',
  })
  return { closed, open, record }
}

describe('classification review fixes · frozen DB guards and sweep bounds', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('refuses moving attendance_record.entry_date out of a closed month', async () => {
    const { org, contract } = await seedContract(11101)
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: `${CLOSED_MONTH}-10`,
      deviceSeconds: EIGHT_HOURS,
      payableSeconds: 0,
    })
    // Create source evidence while the month is writable, then close it to exercise
    // the attendance_record UPDATE guard rather than the segment INSERT guard.
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: CLOSED_MONTH, status: 'closed' })

    await expect(ownerPool().query(
      'UPDATE attendance_record SET entry_date = $2::date WHERE id = $1',
      [record.id, `${OPEN_MONTH}-10`],
    )).rejects.toThrow(/closed.*inputs are frozen after close/s)
    const { rows } = await ownerPool().query<{ entry_date: string; department_id: string | null }>(
      'SELECT entry_date::text AS entry_date, department_id FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(rows[0]).toEqual({ entry_date: `${CLOSED_MONTH}-10`, department_id: org.openDepartmentId })
  })

  it('refuses changing only the department_id of a closed-month attendance row', async () => {
    const { org, contract } = await seedContract(11102)
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: `${CLOSED_MONTH}-10`,
      deviceSeconds: EIGHT_HOURS,
      payableSeconds: 0,
    })
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: CLOSED_MONTH, status: 'closed' })

    await expect(ownerPool().query(
      'UPDATE attendance_record SET department_id = NULL WHERE id = $1',
      [record.id],
    )).rejects.toThrow(/closed.*inputs are frozen after close/s)
    const { rows } = await ownerPool().query<{ department_id: string | null }>(
      'SELECT department_id FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(rows[0]?.department_id).toBe(org.openDepartmentId)
  })

  it('refuses moving day_classification.entry_date out of its closed month', async () => {
    const { record } = await seedClosedClassificationWorld(11103)

    await expect(ownerPool().query(
      'UPDATE day_classification SET entry_date = $2::date WHERE attendance_record_id = $1',
      [record.id, `${OPEN_MONTH}-10`],
    )).rejects.toThrow(/closed.*classification is frozen after close/s)
  })

  it('refuses moving day_classification.employment_contract_id out of a closed department-month', async () => {
    const { open, record } = await seedClosedClassificationWorld(11105)
    await expect(ownerPool().query(
      'UPDATE day_classification SET employment_contract_id = $2 WHERE attendance_record_id = $1',
      [record.id, open.contract.id],
    )).rejects.toThrow(/closed.*classification is frozen after close/s)
  })

  it('allows an updated_at touch on a proposed-month attendance row', async () => {
    const { org, contract } = await seedContract(11104)
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: `${CLOSED_MONTH}-10`,
      deviceSeconds: EIGHT_HOURS,
      payableSeconds: 0,
    })
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: CLOSED_MONTH, status: 'proposed' })

    await expect(ownerPool().query(
      'UPDATE attendance_record SET updated_at = now() WHERE id = $1',
      [record.id],
    )).resolves.toBeDefined()
  })

  it('lets a real roster close drain an unrelated proposed-month refresh without a trigger failure', async () => {
    await seedAttendanceRuleLayer()
    const proposed = await seedContract(11105)
    const writer = await seedContract(11106)
    await seedRosterCoverFixture({ contractIds: [proposed.contract.id], period: CLOSED_MONTH, hours: 8, restWeekdays: [] })
    const proposedRecord = await seedAttendanceRecordFixture({
      employmentContractId: proposed.contract.id,
      departmentId: proposed.org.openDepartmentId,
      entryDate: `${CLOSED_MONTH}-10`,
      deviceSeconds: EIGHT_HOURS,
      payableSeconds: 0,
    })
    await seedAccountingPeriodFixture({
      departmentId: proposed.org.openDepartmentId,
      yearMonth: CLOSED_MONTH,
      status: 'proposed',
    })
    const writerAssignment = await seedAssignmentFixture({
      n: 11106,
      employmentContractId: writer.contract.id,
      rosterPatternId: (await seedPatternFixture({ n: 11106, siteId: writer.org.siteId })).id,
      validFrom: `${OPEN_MONTH}-01`,
      validTo: null,
    })
    const staff = await app.asStaff()

    await expect(createAssignmentService().close(
      writerAssignment.id,
      { valid_to: '2026-10-01', reason: 'review-fix roster drain' },
      {
        actorId: staff.userAccountId,
        actorRole: 'hr',
        realm: 'staff',
        requestId: ulid(),
        legalEntityId: writer.org.legalEntityId,
      },
    )).resolves.toMatchObject({ valid_to: '2026-10-01' })

    const { rows } = await ownerPool().query<{ id: string; entry_date: string }>(
      'SELECT id, entry_date::text AS entry_date FROM attendance_record WHERE id = $1',
      [proposedRecord.id],
    )
    expect(rows).toEqual([{ id: proposedRecord.id, entry_date: `${CLOSED_MONTH}-10` }])
  })

  it('does not sweep pre-rule-set rows or open a missing-coverage item for them', async () => {
    await seedAttendanceRuleLayer()
    const { org, person, contract } = await seedContract(11107)
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-08-16'
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'`,
      [org.legalEntityId],
    )
    const beforeRules = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-08-10',
      deviceSeconds: EIGHT_HOURS,
      payableSeconds: EIGHT_HOURS,
    })
    const missingBeforeRules = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-08-11',
      deviceSeconds: EIGHT_HOURS,
      payableSeconds: EIGHT_HOURS,
    })
    const { rows: activeSets } = await ownerPool().query<{ id: string; version: number }>(
      `SELECT id, version FROM rule_set
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active' LIMIT 1`,
      [org.legalEntityId],
    )
    const activeSet = activeSets[0]
    if (!activeSet) throw new Error('rule fixture has no active system set')
    const runId = await seedRun(activeSet.id, CLOSED_MONTH, person.id)
    await insertClassification(
      beforeRules.id, contract.id, person.id, '2026-08-10', activeSet.id, activeSet.version, runId,
    )
    await ownerPool().query('ALTER TABLE attendance_record DISABLE TRIGGER attendance_record_touch')
    try {
      await ownerPool().query(
        `UPDATE attendance_record SET updated_at = now() - interval '1 day' WHERE id = ANY($1::text[])`,
        [[beforeRules.id, missingBeforeRules.id]],
      )
    } finally {
      await ownerPool().query('ALTER TABLE attendance_record ENABLE TRIGGER attendance_record_touch')
    }

    const { rows: coverage } = await ownerPool().query<{
      records: number; classified: number; missing: number; stale: number; halted: number
    }>(
      `SELECT records, classified, missing, stale, halted
         FROM classification_coverage($1::text[], '2026-08-01'::date, '2026-08-31'::date)`,
      [[contract.id]],
    )
    expect(coverage[0]).toEqual({ records: 2, classified: 1, missing: 1, stale: 0, halted: 0 })

    await sweepClassificationCoverageGaps()
    const { rows: requests } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM classification_request
        WHERE legal_entity_id = $1 AND scope_ref = $2 AND period = '2026-08'`,
      [org.legalEntityId, org.openDepartmentId],
    )
    const { rows: items } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM review_queue_item
        WHERE legal_entity_id = $1 AND kind = 'classification_missing'
          AND department_id = $2 AND period = '2026-08' AND status <> 'resolved'`,
      [org.legalEntityId, org.openDepartmentId],
    )
    expect(requests[0]?.count).toBe(0)
    expect(items[0]?.count).toBe(0)
  })
})
