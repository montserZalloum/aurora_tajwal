import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { createBillingLineService, createBillingRunService, createInvoiceService } from '../../../src/money/billing/index.js'
import {
  registerBillingRunClientApprovalSubscriptions,
  registerInvoiceClientApprovalSubscriptions,
} from '../../../src/surfaces/workflow/subscriptions/invoice-client-approval.js'
import { seedDraftRuleSet, seedReasonCode } from '../../fixtures/p0/index.js'
import { seedChainFixture, seedClientApprovalItem } from '../../fixtures/p6/chains.js'
import { addAttendanceDay, seedDocumentsWorld, writeContext } from '../../fixtures/p7/documents-world.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * `api/test/gates/p7/run-client-station.spec.ts` — gate.md rows 16 and 19;
 * spec §§2.1 and 2.6; W2-4 and delta items 2, 7 and the workflow debt case.
 *
 * The workflow surface owns chain resolution and client-station verdicts. The
 * billing run and invoice issue learn those verdicts only through billing's
 * registered hooks, so this file proves both the in-process run boundary and
 * the real HTTP issue boundary without importing workflow from money code.
 */

const PERIOD = '2026-07'
const HOUR = 3600

async function addRegularPrice(subject: Awaited<ReturnType<typeof seedEngineSubject>>): Promise<void> {
  await ownerPool().query(
    `INSERT INTO price_list_item
       (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
     VALUES ('PLIT-P7T09-CLIENT-REG', $1, $2, $3, 'regular', 2.5000, 'hour')`,
    [subject.lookups.priceListId, subject.lookups.billingTitleId, subject.lookups.gradeIds[0]],
  )
}

async function runTraceId(runId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ trace_id: string }>(
    'SELECT trace_id FROM billing_run WHERE id = $1',
    [runId],
  )
  const traceId = rows[0]?.trace_id
  if (!traceId) throw new Error(`run-client-station: no trace for billing run ${runId}`)
  return traceId
}

describe('P7-T09 · client station gates billing selection and issue', () => {
  it('counts a record held by an unpassed client station, then prices it after approval', async () => {
    registerBillingRunClientApprovalSubscriptions()
    const subject = await seedEngineSubject({ n: 121 })
    await addRegularPrice(subject)
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-06`, payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('run-client-station: no attendance record')
    await seedDayClassificationRows([
      {
        id: 'DC-P7T09-CLIENT',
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
      },
    ])
    const chain = await seedChainFixture({
      scopeKind: 'department',
      scopeRef: subject.org.openDepartmentId,
      clientApprovalEnabled: true,
    })
    const clientStation = chain.stations.find((station) => station.stationKind === 'client_rep')
    if (!clientStation) throw new Error('run-client-station: no client station')
    await seedClientApprovalItem({
      attendanceRecordId: record.id,
      stationId: clientStation.id,
      state: 'pending',
    })

    const service = createBillingRunService()
    const first = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows: firstLines } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'`,
      [record.id],
    )
    expect(firstLines[0]?.n).toBe('0')
    const { rows: firstTrace } = await ownerPool().query<{ produced_value: { client_station_blocked: number } }>(
      'SELECT produced_value FROM resolution_trace WHERE id = $1',
      [await runTraceId(first.run_id)],
    )
    expect(firstTrace[0]?.produced_value.client_station_blocked).toBe(1)

    await ownerPool().query(
      `UPDATE client_approval SET state = 'approved', completed_at = now()
        WHERE attendance_record_id = $1 AND station_id = $2`,
      [record.id, clientStation.id],
    )
    const second = await service.start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    expect(second.run_id).not.toBe(first.run_id)
    const { rows: secondLines } = await ownerPool().query<{ status: string; hour_class: string }>(
      `SELECT status, hour_class FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'`,
      [record.id],
    )
    expect(secondLines).toHaveLength(1)
    expect(secondLines[0]?.status).toBe('draft')
    expect(secondLines[0]?.hour_class).toBe('regular')
  })

  it('serves a billing line trace through the existing kernel trace route', async () => {
    const subject = await seedEngineSubject({ n: 122 })
    await addRegularPrice(subject)
    const rules = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: `${PERIOD}-07`, payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('run-client-station: no trace attendance record')
    await seedDayClassificationRows([
      {
        id: 'DC-P7T09-TRACE-ROUTE',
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
      },
    ])
    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ trace_id: string }>(
      `SELECT trace_id FROM billing_line
        WHERE attendance_record_id = $1 AND status <> 'void'
        ORDER BY id LIMIT 1`,
      [record.id],
    )
    const traceId = rows[0]?.trace_id
    if (!traceId) throw new Error('run-client-station: no billing trace id')
    const substituteTitle = subject.lookups.jobTitleIds[1]
    if (!substituteTitle) throw new Error('run-client-station: no substitute title')
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ('PLIT-P7T09-TRACE-OVERRIDE', $1, $2, $3, 'regular', 4.0000, 'hour')`,
      [subject.lookups.priceListId, substituteTitle, subject.lookups.gradeIds[0]],
    )
    const reason = await seedReasonCode({ domain: 'billing', code: 'P7T09_TRACE_TITLE' })
    const replacement = await createBillingLineService().setTitleOverride(
      (await ownerPool().query<{ id: string }>(
        `SELECT id FROM billing_line
          WHERE attendance_record_id = $1 AND status <> 'void'
          ORDER BY id LIMIT 1`,
        [record.id],
      )).rows[0]!.id,
      {
        billing_title_id: substituteTitle,
        reason_code_id: reason,
        evidence_key: 'p7/t09/trace-reprice',
        note: 'trace version replacement',
      },
      writeCtx(),
    )
    expect(replacement.trace_id).not.toBe(traceId)
    const { agent } = await app.asStaffWith(['rules.trace.read'])
    const response = await agent.get(`/api/traces/${replacement.trace_id}`)
    expect(response.status).toBe(200)
    expect(response.body.id).toBe(replacement.trace_id)
    const labels = (response.body.steps as Array<{ label: string }>).map((step) => step.label)
    expect(labels).toContain('billing price')
    expect(labels).toContain('payroll price')
  })

  it('refuses invoice issue over HTTP while a client-gated source record is unpassed', async () => {
    const world = await seedDocumentsWorld({ names: ['عامل عميل'] })
    const person = world.people[0]
    if (!person) throw new Error('run-client-station: documents fixture seeded no person')
    const day = await addAttendanceDay(world, person.id, `${PERIOD}-06`, [
      { hour_class: 'regular', seconds: 8 * HOUR },
    ])
    const chain = await seedChainFixture({
      scopeKind: 'department',
      scopeRef: world.org.openDepartmentId,
      clientApprovalEnabled: true,
    })
    const clientStation = chain.stations.find((station) => station.stationKind === 'client_rep')
    if (!clientStation) throw new Error('run-client-station: no HTTP client station')
    await seedClientApprovalItem({
      attendanceRecordId: day.recordId,
      stationId: clientStation.id,
      state: 'pending',
    })
    const draft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: PERIOD,
      },
      writeContext('p7-t09-http-drafter'),
    )
    // Deliberately omit `billing.invoice.issue_without_client_approval`: R-22 makes
    // that override a separate sensitive permission, so this request must hit the
    // workflow verdict rather than bypass it.
    const { agent } = await app.asStaffWith(['billing.invoice.issue', 'billing.invoice.manage'])
    const response = await agent.post(`/api/invoices/${draft.invoice.id}/issue`).send({})
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('ClientApprovalOutstanding')
    const { rows } = await ownerPool().query<{ status: string; invoice_id: string | null }>(
      `SELECT bl.status, bl.invoice_id FROM billing_line bl
        WHERE bl.attendance_record_id = $1 AND bl.status <> 'void'`,
      [day.recordId],
    )
    expect(rows[0]?.status).toBe('draft')
    expect(rows[0]?.invoice_id).toBeNull()
  })
})

let app: TestApp

beforeAll(async () => {
  // The HTTP case exercises the house app-bootstrap path. It also registers the
  // same workflow→billing hooks used by the in-process case above.
  app = await createTestApp()
  registerInvoiceClientApprovalSubscriptions()
  registerBillingRunClientApprovalSubscriptions()
})

afterAll(async () => {
  await app?.close()
})
