import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createBillingLineService, createBillingRunService, createInvoiceService } from '../../../src/money/billing/index.js'
import { seedDraftRuleSet, seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  setPayableSeconds,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import {
  addAttendanceDay,
  scopeContext,
  seedDocumentsWorld,
  writeContext,
} from '../../fixtures/p7/documents-world.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { PERMISSIONS } from '../../authz/matrix.js'

/**
 * Re-pinned by PD-657: billing waits for the full client chain, and no permission bypasses
 * an incomplete source-day approval. Run selection, invoice preview and issue all use the
 * shared workflow-owned attendance approval predicate.
 */

const PERIOD = '2026-07'
const HOUR = 3600

async function runTraceId(runId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ trace_id: string }>(
    'SELECT trace_id FROM billing_run WHERE id = $1',
    [runId],
  )
  const traceId = rows[0]?.trace_id
  if (!traceId) throw new Error(`run-client-station: no trace for billing run ${runId}`)
  return traceId
}

describe('P7 · PD-657 full-chain billing approval gate', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('B1 · a real run excludes one unsigned day, and preview plus issue report the same source blocker', async () => {
    const subject = await seedEngineSubject({ n: 121 })
    const [unsignedRecord, approvedRecord] = await seedAttendanceDays({
      contract: subject.contract,
      days: [
        { date: `${PERIOD}-06`, payableSeconds: 8 * HOUR },
        { date: `${PERIOD}-07`, payableSeconds: 8 * HOUR },
      ],
    })
    if (!unsignedRecord || !approvedRecord) throw new Error('PD-657: source population fixture is incomplete')
    const rules = await seedDraftRuleSet({})
    await seedDayClassificationRows([{
      id: 'DC-PD657-B1-APPROVED',
      attendanceRecordId: approvedRecord.id,
      employmentContractId: subject.contract.id,
      personId: subject.person.id,
      entryDate: approvedRecord.entryDate,
      rosterSeconds: 8 * HOUR,
      rosterDayKind: 'work',
      basicSeconds: 8 * HOUR,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison',
      ruleSetId: rules.id,
      ruleSetVersion: 1,
    }])
    await completeDepartmentDaysFixture({
      departmentId: subject.org.openDepartmentId,
      yearMonth: PERIOD,
      unsignedDates: [unsignedRecord.entryDate],
    })

    const started = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: run } = await ownerPool().query<{
      status: string
      counts: { records: number; approval_incomplete: number; approval_incomplete_by_reason: Record<string, number> }
    }>('SELECT status, counts FROM billing_run WHERE id = $1', [started.run_id])
    expect(run[0]?.status).toBe('complete')
    expect(run[0]?.counts).toMatchObject({
      records: 2,
      approval_incomplete: 1,
      approval_incomplete_by_reason: { unsigned: 1 },
    })

    const { rows: lines } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM billing_line
        WHERE attendance_record_id = $1 AND run_id = $2 AND status <> 'void'`,
      [unsignedRecord.id, started.run_id],
    )
    expect(lines[0]?.count).toBe('0')
    const { rows: approvedLines } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM billing_line
        WHERE attendance_record_id = $1 AND run_id = $2 AND status <> 'void'`,
      [approvedRecord.id, started.run_id],
    )
    expect(approvedLines[0]?.count).toBe('1')
    const { rows: trace } = await ownerPool().query<{ produced_value: Record<string, unknown> }>(
      'SELECT produced_value FROM resolution_trace WHERE id = $1',
      [await runTraceId(started.run_id)],
    )
    expect(trace[0]?.produced_value).toMatchObject({
      approval_incomplete: 1,
      approval_incomplete_by_reason: { unsigned: 1 },
    })

    const request = {
      commercial_contract_id: subject.org.commercialContractId,
      work_package_id: subject.org.workPackageId,
      period: PERIOD,
    }
    const invoices = createInvoiceService()
    const draft = await invoices.createDraft(request, writeContext('p7-pd657-b1-drafter'))
    const preview = await invoices.preview(request, scopeContext(subject.org))
    expect(preview.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'approval_chain_incomplete',
        message_ar: 'اعتماد الكشوف اليومية لم يكتمل لكل السجلات المصدرية',
        count: 1,
        reason_counts: { unsigned: 1 },
      }),
    ]))
    const { agent } = await app.asStaffWith(PERMISSIONS.filter((permission) => permission.startsWith('billing.')))
    const issued = await agent.post(`/api/invoices/${draft.invoice.id}/issue`).send({})
    expect(issued.status).toBe(409)
    expect(issued.body.code).toBe('ApprovalChainIncomplete')
    expect(issued.body.details).toMatchObject({ count: 1, reason_counts: { unsigned: 1 } })
  })

  it('bills a sheet completed through an internal-only chain', async () => {
    const subject = await seedEngineSubject({ n: 122 })
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-07`, payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('PD-657: no internal-only attendance record')
    await seedDayClassificationRows([{
      id: 'DC-PD657-INTERNAL',
      attendanceRecordId: record.id,
      employmentContractId: subject.contract.id,
      personId: subject.person.id,
      entryDate: record.entryDate,
      rosterSeconds: 8 * HOUR,
      rosterDayKind: 'work',
      basicSeconds: 8 * HOUR,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison',
      ruleSetId: rules.id,
      ruleSetVersion: 1,
    }])
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })

    const { rows: instance } = await ownerPool().query<{ state: string; chain_id: string; approved_fingerprint: string | null }>(
      `SELECT state, chain_id, approved_fingerprint FROM approval_instance
        WHERE daily_sheet_id = (SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date)
        ORDER BY cycle DESC LIMIT 1`,
      [subject.org.openDepartmentId, record.entryDate],
    )
    expect(instance[0]?.state).toBe('completed')
    expect(instance[0]?.approved_fingerprint).toMatch(/^v2:[a-f0-9]{64}$/)
    const { rows: clientStations } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM approval_station
        WHERE chain_id = $1 AND station_kind = 'client_rep'`,
      [instance[0]?.chain_id],
    )
    expect(clientStations[0]?.count).toBe(0)

    const started = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: lines } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'`,
      [record.id],
    )
    expect(lines).toEqual([{ status: 'draft' }])
    const { rows: counts } = await ownerPool().query<{ counts: { approval_incomplete: number } }>(
      'SELECT counts FROM billing_run WHERE id = $1',
      [started.run_id],
    )
    expect(counts[0]?.counts.approval_incomplete).toBe(0)
  })

  it('keeps billing blocked at an external final station until the client approves', async () => {
    const subject = await seedEngineSubject({ n: 124 })
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-09`, payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('PD-657: no external-final attendance record')
    await seedDayClassificationRows([{
      id: 'DC-PD657-EXTERNAL',
      attendanceRecordId: record.id,
      employmentContractId: subject.contract.id,
      personId: subject.person.id,
      entryDate: record.entryDate,
      rosterSeconds: 8 * HOUR,
      rosterDayKind: 'work',
      basicSeconds: 8 * HOUR,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison',
      ruleSetId: rules.id,
      ruleSetVersion: 1,
    }])
    const clientChain = await seedChainFixture({
      n: 124,
      scopeKind: 'client',
      scopeRef: subject.org.clientId,
      clientApprovalEnabled: true,
      validFrom: '2026-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
        { sequence: 3, stationKind: 'client_rep', roleCode: 'external_client_rep' },
      ],
    })

    await completeDepartmentDaysFixture({
      departmentId: subject.org.openDepartmentId,
      yearMonth: PERIOD,
      stopAtStationKind: 'client_rep',
    })
    const { rows: pending } = await ownerPool().query<{ state: string; station_kind: string }>(
      `SELECT ai.state, station.station_kind
         FROM approval_instance ai
         JOIN approval_station station ON station.id = ai.current_station_id
        WHERE ai.daily_sheet_id = (SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date)
        ORDER BY ai.cycle DESC LIMIT 1`,
      [subject.org.openDepartmentId, record.entryDate],
    )
    expect(pending[0]).toEqual({ state: 'at_station', station_kind: 'client_rep' })

    const blocked = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: blockedCounts } = await ownerPool().query<{
      counts: { approval_incomplete: number; approval_incomplete_by_reason: Record<string, number> }
    }>('SELECT counts FROM billing_run WHERE id = $1', [blocked.run_id])
    expect(blockedCounts[0]?.counts).toMatchObject({
      approval_incomplete: 1,
      approval_incomplete_by_reason: { in_chain: 1 },
    })
    const { rows: noLines } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'`,
      [record.id],
    )
    expect(noLines[0]?.count).toBe('0')

    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    const { rows: completed } = await ownerPool().query<{ state: string; approved_fingerprint: string | null }>(
      `SELECT state, approved_fingerprint FROM approval_instance
        WHERE daily_sheet_id = (SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date)
        ORDER BY cycle DESC LIMIT 1`,
      [subject.org.openDepartmentId, record.entryDate],
    )
    expect(completed[0]?.state).toBe('completed')
    expect(completed[0]?.approved_fingerprint).toMatch(/^v2:[a-f0-9]{64}$/)
    const paid = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: lines } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM billing_line WHERE attendance_record_id = $1 AND run_id = $2 AND status <> 'void'`,
      [record.id, paid.run_id],
    )
    expect(lines).toEqual([{ status: 'draft' }])
    const { rows: paidCounts } = await ownerPool().query<{ counts: { approval_incomplete: number } }>(
      'SELECT counts FROM billing_run WHERE id = $1',
      [paid.run_id],
    )
    expect(paidCounts[0]?.counts.approval_incomplete).toBe(0)
    expect(clientChain.stations.at(-1)?.stationKind).toBe('client_rep')
  })

  it('returns the full-chain preview blocker and refuses issue even for an invoice-issue role', async () => {
    const world = await seedDocumentsWorld({ names: ['عامل عميل'] })
    const person = world.people[0]
    if (!person) throw new Error('PD-657: documents fixture seeded no person')
    const day = await addAttendanceDay(world, person.id, `${PERIOD}-06`, [
      { hour_class: 'regular', seconds: 8 * HOUR },
    ], { completeApproval: false })
    const request = {
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: PERIOD,
    }
    const service = createInvoiceService()
    const preview = await service.preview(request, scopeContext(world.org))
    expect(preview.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'approval_chain_incomplete',
        message_ar: 'اعتماد الكشوف اليومية لم يكتمل لكل السجلات المصدرية',
        count: 1,
        reason_counts: { no_chain: 1 },
      }),
    ]))
    const draft = await service.createDraft(request, writeContext('p7-pd657-drafter'))

    // This is the former override-bearing role shape. The retired permission is not
    // consulted: any incomplete source day always blocks issue.
    const { agent } = await app.asStaffWith(PERMISSIONS.filter((permission) => permission.startsWith('billing.')))
    const response = await agent.post(`/api/invoices/${draft.invoice.id}/issue`).send({})
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('ApprovalChainIncomplete')
    expect(response.body.details).toMatchObject({ count: 1, reason_counts: { no_chain: 1 } })

    const { rows: lines } = await ownerPool().query<{ status: string; invoice_id: string | null }>(
      `SELECT bl.status, bl.invoice_id FROM billing_line bl
        WHERE bl.attendance_record_id = $1 AND bl.status <> 'void'`,
      [day.recordId],
    )
    expect(lines[0]?.status).toBe('draft')
    expect(lines[0]?.invoice_id).toBeNull()
  })

  it('refuses an invoice line from an earlier approval cycle, then bills the current 6 h after a new run', async () => {
    const { userAccountId: billingActorId } = await app.asStaff()
    const billingCtx = writeCtx({ actorId: billingActorId })
    const subject = await seedEngineSubject({ n: 125 })
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-12`, payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('PD-657 delta 1: no stale-basis attendance record')
    await seedDayClassificationRows([{
      id: 'DC-PD657-STALE-BASIS',
      attendanceRecordId: record.id,
      employmentContractId: subject.contract.id,
      personId: subject.person.id,
      entryDate: record.entryDate,
      rosterSeconds: 8 * HOUR,
      rosterDayKind: 'work',
      basicSeconds: 8 * HOUR,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison',
      ruleSetId: rules.id,
      ruleSetVersion: 1,
    }])
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })

    const request = {
      commercial_contract_id: subject.org.commercialContractId,
      work_package_id: subject.org.workPackageId,
      period: PERIOD,
    }
    const runs = createBillingRunService()
    const firstRun = await runs.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      billingCtx,
    )
    const { rows: firstLines } = await ownerPool().query<{
      quantity_seconds: number
      approval_instance_id: string | null
      approved_fingerprint: string | null
    }>(
      `SELECT quantity_seconds, approval_instance_id, approved_fingerprint FROM billing_line
        WHERE attendance_record_id = $1 AND run_id = $2 AND status <> 'void'`,
      [record.id, firstRun.run_id],
    )
    expect(firstLines).toHaveLength(1)
    expect(firstLines[0]).toMatchObject({ quantity_seconds: 8 * HOUR })
    expect(firstLines[0]?.approval_instance_id).toBeTruthy()
    expect(firstLines[0]?.approved_fingerprint).toMatch(/^v2:[a-f0-9]{64}$/)
    const invoices = createInvoiceService()
    const draft = await invoices.createDraft(request, billingCtx)

    // Legacy pre-gate approved snapshot: owner-pool writes model a downstream billing
    // defence case where old stored attendance changed after approval. Current writers and
    // refresh jobs must refuse/skip that state; the billing guard remains for historical data.
    await setPayableSeconds(record.id, 6 * HOUR)
    await ownerPool().query(
      `UPDATE day_classification
          SET actual_seconds = $2, basic_seconds = $2,
              overtime_seconds = 0, rest_day_seconds = 0, holiday_seconds = 0,
              authorised_overtime_seconds = 0, unauthorised_overtime_seconds = 0
        WHERE attendance_record_id = $1`,
      [record.id, 6 * HOUR],
    )
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })

    const preview = await invoices.preview(request, scopeContext(subject.org))
    expect(preview.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'changed_since_billing_run',
        message_ar: 'تغيّر الكشف بعد تشغيل الفوترة — أعِد تشغيل الفوترة',
        count: 1,
      }),
    ]))
    await expect(invoices.issue(draft.invoice.id, {}, billingCtx)).rejects.toMatchObject({
      code: 'BillingApprovalBasisChanged',
      details: { reason: 'changed_since_billing_run', count: 1 },
    })

    const secondRun = await runs.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      billingCtx,
    )
    const { rows: currentLines } = await ownerPool().query<{ quantity_seconds: number }>(
      `SELECT quantity_seconds FROM billing_line
        WHERE attendance_record_id = $1 AND run_id = $2 AND status <> 'void'`,
      [record.id, secondRun.run_id],
    )
    expect(currentLines).toEqual([{ quantity_seconds: 6 * HOUR }])
    await invoices.regenerate(draft.invoice.id, billingCtx)
    const issued = await invoices.issue(draft.invoice.id, {}, billingCtx)
    expect(issued.lines.map((line) => line.quantity_seconds)).toEqual([6 * HOUR])
  })

  it('serves a billing line trace through the existing kernel trace route', async () => {
    const subject = await seedEngineSubject({ n: 123 })
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-08`, payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('PD-657: no trace attendance record')
    await seedDayClassificationRows([{
      id: 'DC-PD657-TRACE-ROUTE',
      attendanceRecordId: record.id,
      employmentContractId: subject.contract.id,
      personId: subject.person.id,
      entryDate: record.entryDate,
      rosterSeconds: 8 * HOUR,
      rosterDayKind: 'work',
      basicSeconds: 8 * HOUR,
      overtimeSeconds: 0,
      restDaySeconds: 0,
      holidaySeconds: 0,
      authorisedOvertimeSeconds: 0,
      unauthorisedOvertimeSeconds: 0,
      classificationSource: 'roster_comparison',
      ruleSetId: rules.id,
      ruleSetVersion: 1,
    }])
    await completeDepartmentDaysFixture({ departmentId: subject.org.openDepartmentId, yearMonth: PERIOD })
    const started = await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ id: string; trace_id: string }>(
      `SELECT id, trace_id FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void' ORDER BY id LIMIT 1`,
      [record.id],
    )
    const line = rows[0]
    if (!line?.trace_id) throw new Error('PD-657: no billing trace id')
    const substituteTitle = subject.lookups.jobTitleIds[1]
    if (!substituteTitle) throw new Error('PD-657: no substitute title')
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ('PLIT-PD657-TRACE-OVERRIDE', $1, $2, $3, 'regular', 4.0000, 'hour')`,
      [subject.lookups.priceListId, substituteTitle, subject.lookups.gradeIds[2]],
    )
    const reason = await seedReasonCode({ domain: 'billing', code: 'PD657_TRACE_TITLE' })
    const replacement = await createBillingLineService().setTitleOverride(
      line.id,
      {
        billing_title_id: substituteTitle,
        reason_code_id: reason,
        evidence_key: 'p7/pd657/trace-reprice',
        note: 'trace version replacement',
      },
      writeCtx(),
    )
    expect(replacement.trace_id).not.toBe(line.trace_id)
    expect(started.run_id).toBeTruthy()
    const { agent } = await app.asStaffWith(['rules.trace.read'])
    const response = await agent.get(`/api/traces/${replacement.trace_id}`)
    expect(response.status).toBe(200)
    expect(response.body.id).toBe(replacement.trace_id)
    const labels = (response.body.steps as Array<{ label: string }>).map((step) => step.label)
    expect(labels).toContain('billing price')
    expect(labels).toContain('payroll price')
  })
})
