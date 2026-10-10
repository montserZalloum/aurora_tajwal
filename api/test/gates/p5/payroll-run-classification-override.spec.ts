import {
  DOMAIN_ERROR_CODES,
  DomainError,
  type StartPayrollRunInput,
} from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/run/service.js'
import { loadPayrollReasonCodes } from '../../../db/seed/p5/reason-codes.js'
import { payrollReasonCodeId } from '../../../db/seed/p5/keys.js'
import { ownerPool } from '../../setup.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'
import { seedPayrollMonthWithClassificationTie } from './payroll-classification-tie.fixture.js'

/**
 * PD-542 / PRD §7.3: only governing roles may waive incomplete classification. A valid
 * waiver uses the same approve/apply audit state machine and exception ledger as other
 * sensitive payroll overrides, atomically with the run.
 */
describe('payroll run classification override', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  beforeEach(async () => {
    await loadPayrollReasonCodes()
  })

  it('reuses an owner reason whose Arabic name matches a phase-5 seed', async () => {
    const seededId = payrollReasonCodeId('RC-P02')
    await ownerPool().query('DELETE FROM reason_code WHERE id = $1', [seededId])
    await ownerPool().query(
      `INSERT INTO reason_code (id, legal_entity_id, domain, name_ar, requires_note, requires_approval)
       VALUES ('OWNER-P5-P02', default_legal_entity_id(), 'payroll', 'إعادة فتح شهر مقفل', true, true)`,
    )

    await expect(loadPayrollReasonCodes()).resolves.toBeUndefined()
    const { rows } = await ownerPool().query<{ id: string; created_by: string | null }>(
      `SELECT id, created_by FROM reason_code
        WHERE legal_entity_id = default_legal_entity_id() AND domain = 'payroll'
          AND name_ar = 'إعادة فتح شهر مقفل' AND retired_at IS NULL`,
    )
    expect(rows).toEqual([{ id: 'OWNER-P5-P02', created_by: null }])
  })

  afterAll(async () => {
    await app?.close()
  })

  it('denies the payroll accountant when classification coverage is incomplete', async () => {
    const { period } = await seedPayrollMonthWithClassificationTie()
    const { agent } = await app.asStaffWith(['payroll.run.compute'])
    const response = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-run-classification-override-accountant-1')
      .send({
        accounting_period_id: period.id,
        version_kind: 'audit',
        classification_override: { note: 'An accountant cannot waive their own missing input' },
      })

    expect(response.status, response.text).toBe(403)
    expect((response.body as { code: string }).code).toBe(DOMAIN_ERROR_CODES.PermissionDenied)
  })

  it('returns ReasonRequired from the service when an authorized caller supplies no reason', async () => {
    const { month, period } = await seedPayrollMonthWithClassificationTie()
    const permissions = ['payroll.run.compute', 'payroll.run.override_classification']
    const { userAccountId } = await app.asStaffWith(permissions)
    const input = {
      accounting_period_id: period.id,
      version_kind: 'audit',
      classification_override: {},
    } as StartPayrollRunInput

    const error = await createPayrollRunService()
      .start(input, {
        actorId: userAccountId,
        actorRole: 'super_admin',
        realm: 'staff',
        requestId: 'p5-run-classification-override-no-reason',
        legalEntityId: month.org.legalEntityId,
        permissions,
      })
      .then(() => null, (caught: unknown) => caught)

    expect(error).toBeInstanceOf(DomainError)
    expect((error as DomainError).code).toBe(DOMAIN_ERROR_CODES.ReasonRequired)
    expect((error as DomainError).status).toBe(422)
  })

  it('rejects a reason code owned by a different legal entity', async () => {
    const { month, period } = await seedPayrollMonthWithClassificationTie()
    const second = await seedSecondLegalEntity()
    try {
      const reasonCodeId = 'P5COVFOREIGNREASON0001'
      await ownerPool().query(
        `INSERT INTO reason_code
           (id, legal_entity_id, domain, name_ar, requires_note)
         VALUES ($1, $2, 'payroll', 'سبب من كيان آخر', false)`,
        [reasonCodeId, second.id],
      )
      const permissions = ['payroll.run.compute', 'payroll.run.override_classification']
      const { userAccountId } = await app.asStaffWith(permissions)
      const error = await createPayrollRunService()
        .start(
          {
            accounting_period_id: period.id,
            version_kind: 'audit',
            classification_override: {
              reason_code_id: reasonCodeId,
              note: 'This code belongs to another legal entity',
            },
          },
          {
            actorId: userAccountId,
            actorRole: 'super_admin',
            realm: 'staff',
            requestId: 'p5-run-classification-override-foreign-reason',
            legalEntityId: month.org.legalEntityId,
            permissions,
          },
        )
        .then(() => null, (caught: unknown) => caught)

      expect(error).toBeInstanceOf(DomainError)
      expect((error as DomainError).code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
      expect((error as DomainError).status).toBe(422)
    } finally {
      await second.cleanup()
    }
  })

  it('applies a note-backed waiver with audit, trace and exception-ledger evidence', async () => {
    const { month, period } = await seedPayrollMonthWithClassificationTie()
    const { agent, userAccountId } = await app.asStaffWith([
      'payroll.run.compute',
      'payroll.run.override_classification',
    ])
    const response = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-run-classification-override-note-1')
      .send({
        accounting_period_id: period.id,
        version_kind: 'audit',
        classification_override: { note: 'Governance approved the exceptional start' },
      })

    expect(response.status, response.text).toBe(201)
    const runId = (response.body as { run_id: string }).run_id
    const { rows: runRows } = await ownerPool().query<{
      classification_override_id: string | null
      classification_override_trace_id: string | null
      rule_snapshot_id: string
    }>(
      `SELECT classification_override_id, classification_override_trace_id, rule_snapshot_id
         FROM payroll_run WHERE id = $1`,
      [runId],
    )
    const overrideId = runRows[0]?.classification_override_id
    const traceId = runRows[0]?.classification_override_trace_id
    expect(overrideId).toBeTruthy()
    expect(traceId).toBeTruthy()

    const { rows: overrides } = await ownerPool().query<{
      status: string
      subject_ref: Record<string, unknown>
      note: string | null
    }>(`SELECT status, subject_ref, note FROM "override" WHERE id = $1`, [overrideId])
    expect(overrides[0]).toMatchObject({
      status: 'applied',
      note: 'Governance approved the exceptional start',
      subject_ref: {
        kind: 'payroll_run_classification',
        accounting_period_id: period.id,
        missing: month.dayCount,
        stale: 0,
      },
    })
    expect(overrides[0]?.subject_ref['contract_ids']).toContain(month.contract.id)

    const { rows: reasonCodes } = await ownerPool().query<{
      legal_entity_id: string
      domain: string
      system_key: string | null
      name_ar: string
      requires_note: boolean
    }>(
      `SELECT rc.legal_entity_id, rc.domain, rc.system_key, rc.name_ar, rc.requires_note
         FROM reason_code rc JOIN "override" o ON o.reason_code_id = rc.id
        WHERE o.id = $1`,
      [overrideId],
    )
    expect(reasonCodes[0]).toMatchObject({
      legal_entity_id: month.org.legalEntityId,
      domain: 'payroll',
      system_key: 'payroll.classification_override',
      name_ar: 'احتساب الرواتب رغم نقص تصنيف أيام الدوام',
      requires_note: true,
    })

    const { rows: ledger } = await ownerPool().query<{ kind: string; actor_id: string }>(
      `SELECT kind, actor_id FROM exception_ledger_entry WHERE override_id = $1`,
      [overrideId],
    )
    expect(ledger).toEqual([{ kind: 'applied', actor_id: userAccountId }])
    const { rows: audits } = await ownerPool().query<{ action: string; actor_id: string }>(
      `SELECT action, actor_id FROM audit_event
        WHERE entity_type = 'override' AND entity_id = $1 AND action IN ('approve', 'apply')
        ORDER BY action`,
      [overrideId],
    )
    // OverrideService audits the approval transition; apply writes the immutable ledger row.
    expect(audits.map((row) => row.action).toSorted()).toEqual(['approve'])
    expect(audits.every((row) => row.actor_id === userAccountId)).toBe(true)

    const { rows: traces } = await ownerPool().query<{
      rule_set_id: string
      produced_value: Record<string, unknown>
      steps: Array<Record<string, unknown>>
    }>(
      `SELECT rule_set_id, produced_value, steps FROM resolution_trace WHERE id = $1`,
      [traceId],
    )
    expect(traces[0]?.rule_set_id).toBe(runRows[0]?.rule_snapshot_id)
    expect(traces[0]?.produced_value).toMatchObject({
      classification_coverage: 'waived',
      missing: month.dayCount,
      stale: 0,
    })
    expect(traces[0]?.steps[0]).toMatchObject({
      kind: 'override',
      label: 'Classification coverage gaps waived',
      value: expect.stringContaining('"missing"'),
    })
    const { rows: refusalAudits } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event
        WHERE entity_type = 'payroll_run' AND entity_id = $1 AND actor_id = $2
          AND action = 'reject' AND after ->> 'start_refused' = 'true'`,
      [runId, userAccountId],
    )
    expect(refusalAudits[0]?.n).toBe(0)
  })

  it('ignores an override on complete coverage and records no override', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [4, 5],
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const { agent } = await app.asStaffWith([
      'payroll.run.compute',
      'payroll.run.override_classification',
    ])
    const response = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-run-classification-override-noop-1')
      .send({
        accounting_period_id: period.id,
        version_kind: 'audit',
        classification_override: { note: 'No gap should mean no exception decision' },
      })

    expect(response.status, response.text).toBe(201)
    const runId = (response.body as { run_id: string }).run_id
    const { rows: runRows } = await ownerPool().query<{ classification_override_id: string | null }>(
      `SELECT classification_override_id FROM payroll_run WHERE id = $1`,
      [runId],
    )
    expect(runRows[0]?.classification_override_id).toBeNull()
    const { rows: overrides } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM "override"
        WHERE subject_ref ->> 'kind' = 'payroll_run_classification'`,
    )
    expect(overrides[0]?.n).toBe(0)
  })
})
