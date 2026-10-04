import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCOPE_LEVELS, type RuleKind, type ScopeLevel, type Targeting } from '@tajwal/contracts'
import { NoRuleResolves } from '@tajwal/contracts'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import * as classificationOperations from '../../../src/operations/classification/index.js'
import { createClassificationTriggerDispatcher } from '../../../src/operations/classification/index.js'
import { drainRefreshQueue } from '../../../src/operations/rostering/projections/drain.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  seedLookupsFixture,
  seedOrgFixture,
  witnessScaffolder,
  type OrgFixture,
  type ScaffolderFixture,
} from '../../fixtures/p1/index.js'
import { seedAssignmentFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedOvertimeAuthorizationFixture,
  withAttendanceSettings,
  supersedeActiveSystemRuleSetFixture,
} from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * E2E-R02-016 — QA Run 02 retest D507/D508: an E-3 rate amendment effective on the 1st of a
 * month left every attendance row of that month on the ENDED predecessor; the successor had
 * 0 rows, so the re-run priced basic = 0 while social security was still charged (negative net).
 *
 * `amend()` closed the predecessor and inserted the successor, and nothing moved the person's
 * days: attendance_record / punch_pair / day_classification / billing_classification are keyed
 * by `employment_contract_id`, and so is the roster (`pattern_assignment`), which classification
 * needs. Days from `effective_from` belong to the successor (`[from, to)`), earlier days do not.
 */
const AMEND_ON = '2026-08-01'

function actor(org: OrgFixture, additionalDepartmentId?: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'R02016ACTOR00000000000000',
      realm: 'staff',
      roles: ['hr'],
      permissions: [...PERMISSIONS],
      legalEntityId: org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      ...(additionalDepartmentId === undefined ? [] : [{ kind: 'department' as const, ref: additionalDepartmentId }]),
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf: AMEND_ON,
  }
}

function writeContext(org: OrgFixture, reason = 'E2E-R02-016 classification baseline'): WriteContext {
  return {
    actorId: 'R02016ACTOR00000000000000',
    actorRole: 'hr',
    realm: 'staff',
    requestId: 'R02016CLASSIFICATIONREQUEST',
    reason,
    legalEntityId: org.legalEntityId,
  }
}

async function seedClassifierMonth(org: OrgFixture, contractId: string): Promise<WriteContext> {
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01'
      WHERE kind = 'system' AND status = 'active'`,
  )
  await seedRosterCoverFixture({ contractIds: [contractId], period: '2026-08', hours: 8 })
  const ctx = writeContext(org)
  // The fixture bypasses the roster writer; drain its queued generation through the real
  // consumer before the baseline records are inserted.
  await withTransaction((tx) => drainRefreshQueue(tx, ctx))
  return ctx
}

async function seedTimedAttendanceDay(
  employmentContractId: string,
  departmentId: string,
  entryDate: string,
  payableSeconds: number,
  inAt: string,
  outAt: string,
) {
  return seedAttendanceRecordFixture({
    employmentContractId,
    departmentId,
    entryDate,
    deviceSeconds: payableSeconds,
    payableSeconds,
    sourceFlag: 'يدوي',
    segments: [{ inAt: inAt, outAt: outAt, origin: 'supervisor_typed' }],
  })
}

async function classifyBaseline(
  employmentContractId: string,
  ctx: WriteContext,
  fromDate = '2026-08-01',
  toDate = '2026-08-31',
): Promise<void> {
  await createClassificationTriggerDispatcher().dispatch(
    { kind: 'roster_change', employmentContractId, fromDate, toDate },
    ctx,
  )
}

async function installAttendanceTypeRule(): Promise<void> {
  const { rows } = await ownerPool().query<{
    kind: string
    targeting: Targeting
    priority: number
    scope_level: number
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'`,
  )
  const rules: RuleSpec[] = rows.map((row, index) => ({
    id: `W2COPY${String(index).padStart(3, '0')}`,
    kind: row.kind as RuleKind,
    targeting: row.targeting,
    priority: row.priority,
    scopeLevel: row.scope_level as ScopeLevel,
    templateId: row.template_id,
    parameters: row.parameters,
  }))
  const sourceRule = rows.find((row) => row.kind === 'classification_source')
  if (!sourceRule) throw new Error('W2 rule fixture has no classification_source template')
  rules.push({
    id: 'RULE-W2-SHIFTS-CLASSIFIER',
    kind: 'classification_source',
    targeting: { all: [{ attr: 'attendance_type', op: 'eq', value: 'شفتات' }] },
    priority: 100,
    scopeLevel: SCOPE_LEVELS.system,
    templateId: sourceRule.template_id,
    parameters: {
      enabled: true,
      source: 'checkout_threshold',
      standard_day_hours: null,
      checkout_bands: [],
      night_bands: [],
      regular_hours: '6.0000',
      calendar_base: 'roster_comparison',
      date_overrides: [],
      partial_hour_unit: '0.1000',
      time_parsing: 'hh:mm',
      weekday_as_holiday: [],
    },
  })
  await supersedeActiveSystemRuleSetFixture(rules, {
    ruleSetId: 'RS-W2-CONTRACT-INPUTS',
    effectiveFrom: '2026-01-01',
  })
}

async function classificationOutcome(recordId: string) {
  const { rows } = await ownerPool().query<{
    employment_contract_id: string
    classification_source: string
    basic_seconds: number
    overtime_seconds: number
    authorised_overtime_seconds: number
    unauthorised_overtime_seconds: number
    input_hash: string
    trace_id: string
  }>(
    `SELECT ar.employment_contract_id, dc.classification_source, dc.basic_seconds,
            dc.overtime_seconds, dc.authorised_overtime_seconds,
            dc.unauthorised_overtime_seconds, dc.input_hash, dc.trace_id
       FROM attendance_record ar
       JOIN day_classification dc ON dc.attendance_record_id = ar.id
      WHERE ar.id = $1`,
    [recordId],
  )
  if (!rows[0]) throw new Error(`classification is missing for attendance_record ${recordId}`)
  return rows[0]
}

async function coverageFor(contractId: string) {
  const { rows } = await ownerPool().query<{
    records: number
    classified: number
    missing: number
    stale: number
    halted: number
  }>(
    `SELECT records, classified, missing, stale, halted
       FROM classification_coverage($1::text[], '2026-08-01'::date, '2026-08-31'::date)`,
    [[contractId]],
  )
  return rows[0]
}

async function latestContractChangeRun(contractId: string) {
  const { rows } = await ownerPool().query<{
    trigger_kind: string
    scope_kind: string
    scope_ref: string
    period: string
    status: string
    record_count: number
    changed_count: number
  }>(
    `SELECT trigger_kind, scope_kind, scope_ref, period, status, record_count, changed_count
       FROM classification_run
      WHERE trigger_kind = 'contract_change' AND scope_kind = 'contract' AND scope_ref = $1
      ORDER BY started_at DESC, id DESC LIMIT 1`,
    [contractId],
  )
  return rows[0]
}

describe('E2E-R02-016 · amend moves the days from effective_from onto the successor', () => {
  let app: TestApp
  let org: OrgFixture
  let scaffolder: ScaffolderFixture

  beforeAll(async () => {
    app = await createTestApp()
  })
  afterAll(async () => {
    await app.close()
  })
  beforeEach(async () => {
    org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    scaffolder = await witnessScaffolder({ org, lookups })
  })

  async function seedDays(dates: string[]) {
    for (const entryDate of dates) {
      await seedAttendanceRecordFixture({
        employmentContractId: scaffolder.contractId,
        departmentId: org.openDepartmentId,
        entryDate,
        deviceSeconds: 8 * 3600,
        payableSeconds: 8 * 3600,
      })
    }
  }

  async function attendanceOwners(): Promise<Record<string, string>> {
    const { rows } = await ownerPool().query<{ entry_date: string; employment_contract_id: string }>(
      `SELECT entry_date::text AS entry_date, employment_contract_id FROM attendance_record
        WHERE person_id = $1 ORDER BY entry_date`,
      [scaffolder.personId],
    )
    return Object.fromEntries(rows.map((r) => [r.entry_date, r.employment_contract_id]))
  }

  it.each([
    ['the 1st of the month', '2026-08-01'],
    ['mid-month', '2026-08-15'],
  ])('amend effective %s: days before stay, days from it follow the successor', async (_label, from) => {
    const before = '2026-07-31'
    const dayBefore = '2026-08-14'
    await seedDays([before, '2026-08-01', dayBefore, '2026-08-15', '2026-08-20'])
    const result = await createContractService().amend(
      scaffolder.contractId,
      {
        effective_from: from,
        changes: { pay_rate: '45.0000' },
        reason: 'E2E-R02-016 witness',
      },
      actor(org),
    )
    const successorId = result.successor.id
    const owners = await attendanceOwners()
    for (const [date, owner] of Object.entries(owners)) {
      expect(owner, `attendance ${date}`).toBe(date < from ? scaffolder.contractId : successorId)
    }
    expect(Object.keys(owners), 'no row lost or duplicated').toHaveLength(5)
  })

  it('splits the roster assignment at the boundary so classification still finds a roster', async () => {
    await seedAssignmentFixture({
      employmentContractId: scaffolder.contractId,
      validFrom: '2026-07-01',
      validTo: null,
    })
    const result = await createContractService().amend(
      scaffolder.contractId,
      { effective_from: AMEND_ON, changes: { pay_rate: '45.0000' }, reason: 'E2E-R02-016 witness' },
      actor(org),
    )
    const { rows } = await ownerPool().query<{
      employment_contract_id: string
      valid_from: string
      valid_to: string | null
    }>(
      `SELECT employment_contract_id, valid_from::text AS valid_from, valid_to::text AS valid_to
         FROM pattern_assignment WHERE person_id = $1 ORDER BY valid_from`,
      [scaffolder.personId],
    )
    expect(rows).toEqual([
      { employment_contract_id: scaffolder.contractId, valid_from: '2026-07-01', valid_to: AMEND_ON },
      { employment_contract_id: result.successor.id, valid_from: AMEND_ON, valid_to: null },
    ])
  })

  it('reclassifies attendance-type changes on the successor and records a complete contract_change run', async () => {
    const ctx = await seedClassifierMonth(org, scaffolder.contractId)
    await installAttendanceTypeRule()
    const record = await seedTimedAttendanceDay(
      scaffolder.contractId,
      org.openDepartmentId,
      '2026-08-14',
      10 * 3600,
      '2026-08-14T07:00:00+03:00',
      '2026-08-14T17:00:00+03:00',
    )
    await classifyBaseline(scaffolder.contractId, ctx)
    const before = await classificationOutcome(record.id)
    expect(before).toMatchObject({
      employment_contract_id: scaffolder.contractId,
      classification_source: 'roster_comparison',
      basic_seconds: 8 * 3600,
      overtime_seconds: 2 * 3600,
    })

    const result = await createContractService().amend(
      scaffolder.contractId,
      {
        effective_from: AMEND_ON,
        changes: { attendance_type: 'شفتات', pay_rate_kind: 'monthly' },
        reason: 'E2E-R02-016 classifier input change',
      },
      actor(org),
    )
    const after = await classificationOutcome(record.id)
    const trace = await ownerPool().query<{ steps: unknown }>(
      `SELECT rt.steps FROM resolution_trace rt WHERE rt.id = $1`,
      [after.trace_id],
    )
    expect(after).toMatchObject({
      employment_contract_id: result.successor.id,
      classification_source: 'checkout_threshold',
      basic_seconds: 6 * 3600,
      overtime_seconds: 4 * 3600,
    })
    expect(after.input_hash).not.toBe(before.input_hash)
    expect(after.trace_id).not.toBe(before.trace_id)
    expect(JSON.stringify(trace.rows[0]?.steps)).toContain('RULE-W2-SHIFTS-CLASSIFIER')
    expect(await latestContractChangeRun(result.successor.id)).toMatchObject({
      trigger_kind: 'contract_change',
      scope_kind: 'contract',
      scope_ref: result.successor.id,
      period: '2026-08',
      status: 'complete',
      record_count: 1,
    })
    expect(await coverageFor(result.successor.id)).toEqual({
      records: 1,
      classified: 1,
      missing: 0,
      stale: 0,
      halted: 0,
    })
    const predecessorRows = await ownerPool().query(
      `SELECT 1 FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date >= $2::date
       UNION ALL
       SELECT 1 FROM day_classification
        WHERE employment_contract_id = $1 AND entry_date >= $2::date`,
      [scaffolder.contractId, AMEND_ON],
    )
    expect(predecessorRows.rows).toHaveLength(0)
  })

  it('moves re-keyed days to the successor department and freezes that department-month', async () => {
    const ctx = await seedClassifierMonth(org, scaffolder.contractId)
    const record = await seedTimedAttendanceDay(
      scaffolder.contractId,
      org.openDepartmentId,
      '2026-08-14',
      8 * 3600,
      '2026-08-14T07:00:00+03:00',
      '2026-08-14T15:00:00+03:00',
    )
    await classifyBaseline(scaffolder.contractId, ctx)

    const result = await createContractService().amend(
      scaffolder.contractId,
      {
        effective_from: AMEND_ON,
        changes: { department_id: org.closedDepartmentId, pay_rate: '45.0000' },
        reason: 'E2E-R02-016 department re-key',
      },
      actor(org, org.closedDepartmentId),
    )
    expect(result.successor.department_id).toBe(org.closedDepartmentId)
    const { rows: rekeyed } = await ownerPool().query<{
      employment_contract_id: string
      department_id: string
      classification_id: string | null
    }>(
      `SELECT ar.employment_contract_id, ar.department_id, dc.id AS classification_id
         FROM attendance_record ar LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.id = $1`,
      [record.id],
    )
    expect(rekeyed[0]).toMatchObject({
      employment_contract_id: result.successor.id,
      department_id: org.closedDepartmentId,
    })
    expect(rekeyed[0]?.classification_id).toBeTruthy()
    expect(await coverageFor(result.successor.id)).toEqual({
      records: 1,
      classified: 1,
      missing: 0,
      stale: 0,
      halted: 0,
    })

    await seedAccountingPeriodFixture({
      departmentId: org.closedDepartmentId,
      yearMonth: '2026-08',
      status: 'proposed',
    })
    await expect(ownerPool().query(
      'UPDATE attendance_record SET payable_seconds = payable_seconds - 1 WHERE id = $1',
      [record.id],
    )).rejects.toThrow(/proposed.*withdraw the close proposal first/s)
  })

  it('commits an amend when the contract-change dispatcher reports a subject halt and leaves the day uncovered', async () => {
    const record = await seedTimedAttendanceDay(
      scaffolder.contractId,
      org.openDepartmentId,
      '2026-08-14',
      8 * 3600,
      '2026-08-14T07:00:00+03:00',
      '2026-08-14T15:00:00+03:00',
    )
    const halt = new NoRuleResolves({
      kind: 'classification_source',
      subject: { employment_contract_id: scaffolder.contractId, entry_date: '2026-08-14' },
    })
    const dispatch = vi.fn(async () => { throw halt })
    const dispatcherSpy = vi
      .spyOn(classificationOperations, 'createClassificationTriggerDispatcher')
      .mockReturnValue({ dispatch } as unknown as ReturnType<typeof classificationOperations.createClassificationTriggerDispatcher>)

    let successorId = ''
    try {
      const result = await createContractService().amend(
        scaffolder.contractId,
        { effective_from: AMEND_ON, changes: { pay_rate: '45.0000' }, reason: 'subject halt is a coverage gap' },
        actor(org),
      )
      successorId = result.successor.id
    } finally {
      dispatcherSpy.mockRestore()
    }

    expect(successorId).not.toBe('')
    expect(successorId).not.toBe(scaffolder.contractId)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(await coverageFor(successorId)).toEqual({
      records: 1,
      classified: 0,
      missing: 1,
      stale: 0,
      halted: 0,
    })
    const { rows } = await ownerPool().query<{ employment_contract_id: string }>(
      'SELECT employment_contract_id FROM attendance_record WHERE id = $1',
      [record.id],
    )
    expect(rows[0]?.employment_contract_id).toBe(successorId)
  })

  it('changes the overtime authorisation split when the successor is not overtime eligible', async () => {
    await withAttendanceSettings({ otAuthorizationGateFrom: null }, async () => {
      const ctx = await seedClassifierMonth(org, scaffolder.contractId)
      await seedOvertimeAuthorizationFixture({
        departmentId: org.openDepartmentId,
        fromDate: '2026-08-01',
        toDate: '2026-08-31',
      })
      const record = await seedTimedAttendanceDay(
        scaffolder.contractId,
        org.openDepartmentId,
        '2026-08-14',
        12 * 3600,
        '2026-08-14T06:00:00+03:00',
        '2026-08-14T18:00:00+03:00',
      )
      await classifyBaseline(scaffolder.contractId, ctx)
      const before = await classificationOutcome(record.id)
      expect(before).toMatchObject({
        classification_source: 'roster_comparison',
        overtime_seconds: 4 * 3600,
        authorised_overtime_seconds: 4 * 3600,
        unauthorised_overtime_seconds: 0,
      })

      const result = await createContractService().amend(
        scaffolder.contractId,
        {
          effective_from: AMEND_ON,
          changes: { overtime_eligible: false },
          reason: 'E2E-R02-016 overtime eligibility change',
        },
        actor(org),
      )
      const after = await classificationOutcome(record.id)
      expect(after).toMatchObject({
        employment_contract_id: result.successor.id,
        overtime_seconds: 4 * 3600,
        authorised_overtime_seconds: 0,
        unauthorised_overtime_seconds: 4 * 3600,
      })
      expect(after.input_hash).not.toBe(before.input_hash)
      expect(after.trace_id).not.toBe(before.trace_id)
      expect(await latestContractChangeRun(result.successor.id)).toMatchObject({
        status: 'complete',
        record_count: 1,
      })
      expect(await coverageFor(result.successor.id)).toEqual({
        records: 1,
        classified: 1,
        missing: 0,
        stale: 0,
        halted: 0,
      })
    })
  })

  it.each([
    ['proposed', 'PeriodProposed', 409],
    ['closed', 'PeriodClosed', 409],
  ] as const)('refuses amendment through a %s period without closing or moving attendance', async (status, code, httpStatus) => {
    await seedDays(['2026-08-14'])
    const { rows: departmentRows } = await ownerPool().query<{ department_id: string }>(
      'SELECT department_id FROM employment_contract WHERE id = $1',
      [scaffolder.contractId],
    )
    const departmentId = departmentRows[0]?.department_id
    if (!departmentId) throw new Error('the contract fixture needs a department for the frozen-period case')
    await seedAccountingPeriodFixture({
      departmentId,
      yearMonth: '2026-08',
      status,
    })
    await expect(
      createContractService().amend(
        scaffolder.contractId,
        { effective_from: AMEND_ON, changes: { pay_rate: '45.0000' }, reason: 'frozen period check' },
        actor(org),
      ),
    ).rejects.toMatchObject({ code, status: httpStatus })
    const contracts = await ownerPool().query<{ id: string; effective_to: string | null }>(
      `SELECT id, effective_to::text FROM employment_contract WHERE person_id = $1 ORDER BY id`,
      [scaffolder.personId],
    )
    expect(contracts.rows).toEqual([{ id: scaffolder.contractId, effective_to: null }])
    expect(await attendanceOwners()).toEqual({ '2026-08-14': scaffolder.contractId })
  })
})
