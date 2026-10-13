import { Dec } from '@tajwal/contracts'
import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { allowedPermissions } from '../../authz/matrix.js'
import { seedDraftRuleSet, seedUser } from '../../fixtures/p0/index.js'
import { seedDailySheetFixture, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
} from '../../fixtures/p7/engine-world.js'
import { seedLegacyCompletedApproval } from '../../fixtures/approval/legacy-approved.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { writeClassificationsViaWriter, writeContext } from '../../fixtures/p7/documents-world.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const PERIOD = '2026-07'
const HOUR = 3600
const BILLING_PERMISSIONS = [
  'attendance.queue.manage',
  'billing.run.start',
  'billing.billing_line.read',
  'billing.invoice.manage',
  'billing.invoice.issue',
] as const

type SeededUnauthorisedDay = {
  subject: Awaited<ReturnType<typeof seedEngineSubject>>
  record: { id: string; entryDate: string }
  sheetId: string
  queueItemId: string
}

type LineRow = {
  id: string
  run_id: string
  hour_class: string
  quantity_seconds: number
  unit_rate: string | null
  amount: string | null
  billable: boolean
  hold_reason: string | null
  status: string
}

async function seedUnauthorisedDay(options: {
  n: number
  unauthorisedSeconds: number
  authorisedSeconds?: number
  billingReady?: boolean
}): Promise<SeededUnauthorisedDay> {
  const subject = await seedEngineSubject({ n: options.n, billingReady: options.billingReady })
  const rules = await seedDraftRuleSet({})
  const authorisedSeconds = options.authorisedSeconds ?? 0
  const payableSeconds = 8 * HOUR + authorisedSeconds + options.unauthorisedSeconds
  const [record] = await seedAttendanceDays({
    contract: subject.contract,
    days: [{ date: `${PERIOD}-06`, payableSeconds }],
  })
  if (!record) throw new Error('PD-679: attendance fixture did not create its record')

  await seedDayClassificationRows([{
    id: `DC-PD679-${options.n}`,
    attendanceRecordId: record.id,
    employmentContractId: subject.contract.id,
    personId: subject.person.id,
    entryDate: record.entryDate,
    rosterSeconds: 8 * HOUR,
    rosterDayKind: 'work',
    basicSeconds: 8 * HOUR,
    overtimeSeconds: authorisedSeconds + options.unauthorisedSeconds,
    restDaySeconds: 0,
    holidaySeconds: 0,
    authorisedOvertimeSeconds: authorisedSeconds,
    unauthorisedOvertimeSeconds: options.unauthorisedSeconds,
    classificationSource: 'roster_comparison',
    ruleSetId: rules.id,
    ruleSetVersion: 1,
  }])
  await writeClassificationsViaWriter([record.id], writeContext(`pd679-classification-${options.n}`))
  const sheet = await seedDailySheetFixture({
    departmentId: subject.org.openDepartmentId,
    siteId: subject.org.siteId,
    sheetDate: record.entryDate,
  })
  // Chain validity is data-backed: create the preparer role's manage permission before
  // the client-scoped chain is read by billing's approval predicate.
  await seedUser({
    login: `pd679-chain-preparer-${ulid()}`,
    roles: [{ code: 'site_supervisor', permissions: allowedPermissions('site_supervisor') }],
    scopes: [{ kind: 'legal_entity', ref: subject.org.legalEntityId }],
  })
  await seedChainFixture({
    n: options.n,
    scopeKind: 'client',
    scopeRef: subject.org.clientId,
    clientApprovalEnabled: true,
    validFrom: '2020-01-01',
    stations: [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
    ],
  })
  const queueItem = await seedReviewQueueItemFixture({
    kind: 'unauthorised_overtime',
    subjectRef: {
      employment_contract_id: subject.contract.id,
      entry_date: record.entryDate,
    },
    period: PERIOD,
    departmentId: subject.org.openDepartmentId,
    siteId: subject.org.siteId,
    personId: subject.person.id,
    blocksClose: true,
  })
  return { subject, record, sheetId: sheet.id, queueItemId: queueItem.id }
}

async function runBilling(agent: ReturnType<TestApp['anonymous']>, subject: SeededUnauthorisedDay, key: string): Promise<string> {
  const response = await agent
    .post('/api/billing/runs')
    .set('Idempotency-Key', key)
    .send({
      scope: { commercial_contract_id: subject.subject.org.commercialContractId },
      period: PERIOD,
    })
  expect(response.status, `B-1 run returned ${response.status}: ${response.text}`).toBe(201)
  return String(response.body.run_id)
}

async function liveLines(recordId: string): Promise<LineRow[]> {
  const { rows } = await ownerPool().query<LineRow>(
    `SELECT id, run_id, hour_class, quantity_seconds, unit_rate::text AS unit_rate,
            amount::text AS amount, billable, hold_reason, status
       FROM billing_line
      WHERE attendance_record_id = $1
        AND adjusts_billing_line_id IS NULL
        AND status <> 'void'
      ORDER BY hour_class, hold_reason NULLS FIRST, id`,
    [recordId],
  )
  return rows
}

function invoiceRequest(subject: SeededUnauthorisedDay) {
  return {
    commercial_contract_id: subject.subject.org.commercialContractId,
    work_package_id: subject.subject.org.workPackageId,
    period: PERIOD,
  }
}

async function projectManagerAgent(app: TestApp) {
  const { rows } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
  )
  const legalEntityId = rows[0]?.id
  if (!legalEntityId) throw new Error('PD-679: default legal entity is missing')

  const { id } = await seedUser({
    login: `pd679-project-manager-${ulid()}`,
    roles: [{ code: 'project_manager', permissions: allowedPermissions('project_manager') }],
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
  })
  return app.as(id)
}

async function acceptBeforeFinalApproval(app: TestApp, seeded: SeededUnauthorisedDay) {
  const agent = await projectManagerAgent(app)
  const resolved = await agent
    .post(`/api/review-queue/${seeded.queueItemId}/resolve`)
    .send({ resolution_kind: 'accepted_unauthorised' })
  expect(resolved.status, `T-7 resolution returned ${resolved.status}: ${resolved.text}`).toBe(201)
  expect(resolved.body.item).toMatchObject({
    id: seeded.queueItemId,
    status: 'resolved',
    resolution_kind: 'accepted_unauthorised',
  })

  // Resolve the exception while the day is still mutable, then pass it through the normal
  // readiness/sign flow. The final fingerprint is recorded only after T-7 has settled.
  await completeDepartmentDaysFixture({
    departmentId: seeded.subject.org.openDepartmentId,
    yearMonth: PERIOD,
  })
  await writeClassificationsViaWriter(
    [seeded.record.id],
    writeContext(`pd679-final-classification-${seeded.record.id}`),
  )
  return agent
}

describe('PD-679 · accepted unauthorised overtime uses the regular billing rate', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('keeps an unresolved two-hour item held and blocks invoice issue', async () => {
    const seeded = await seedUnauthorisedDay({ n: 67901, unauthorisedSeconds: 2 * HOUR })
    // Readiness now refuses this approved-but-unresolved combination. Model it as
    // pre-gate legacy approval so the billing and invoice defenses stay covered.
    await seedLegacyCompletedApproval(seeded.sheetId)
    const { agent } = await app.asStaffWith(BILLING_PERMISSIONS)
    // Queue quantities are reviewer evidence; pricing reads the 7200 seconds in classification.
    await ownerPool().query(`UPDATE review_queue_item SET evidence = evidence || '{"unauthorised_seconds":900}'::jsonb WHERE id = $1`, [seeded.queueItemId])
    await runBilling(agent, seeded, 'pd679-open-run')

    const lines = await liveLines(seeded.record.id)
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ hour_class: 'regular', quantity_seconds: 8 * HOUR, billable: true, status: 'draft' }),
      expect.objectContaining({
        hour_class: 'overtime',
        quantity_seconds: 2 * HOUR,
        hold_reason: 'unauthorised_overtime',
        billable: false,
        status: 'held',
      }),
    ]))

    const preview = await agent.post('/api/invoices/preview').send(invoiceRequest(seeded))
    expect(preview.status).toBe(201)
    expect(preview.body.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'held_lines' }),
    ]))
    const draft = await agent.post('/api/invoices').send(invoiceRequest(seeded))
    expect(draft.status).toBe(201)
    const issue = await agent.post(`/api/invoices/${draft.body.invoice.id}/issue`).send({})
    expect(issue.status).toBe(409)
    expect(issue.body.code).toBe('HeldLines')
  })

  it('resolves through T-7, reprices the accepted hours at regular rate, and issues the invoice', async () => {
    const seeded = await seedUnauthorisedDay({ n: 67902, unauthorisedSeconds: 2 * HOUR })
    const agent = await acceptBeforeFinalApproval(app, seeded)
    const secondRunId = await runBilling(agent, seeded, 'pd679-accepted-final-run')
    const lines = await liveLines(seeded.record.id)
    expect(lines).toHaveLength(1)
    const regular = lines[0]!
    expect(regular).toMatchObject({
      run_id: secondRunId,
      hour_class: 'regular',
      quantity_seconds: 10 * HOUR,
      amount: '25.0000',
      billable: true,
      hold_reason: null,
      status: 'draft',
    })
    expect(new Dec(regular.unit_rate ?? '0').eq('2.5000')).toBe(true)

    const detail = await agent.get(`/api/billing/lines/${regular.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.trace).toEqual(expect.arrayContaining([
      expect.objectContaining({
        label: 'accepted_unauthorised overtime → regular rate',
        from: `review_queue_item:${seeded.queueItemId}`,
        value: String(2 * HOUR),
        unit: 'seconds',
      }),
    ]))

    const request = invoiceRequest(seeded)
    const preview = await agent.post('/api/invoices/preview').send(request)
    expect(preview.status).toBe(201)
    expect(preview.body.blockers).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'held_lines' }),
    ]))
    const draft = await agent.post('/api/invoices').send(request)
    expect(draft.status).toBe(201)
    const issued = await agent.post(`/api/invoices/${draft.body.invoice.id}/issue`).send({})
    expect(issued.status).toBe(201)
    const billableTotal = lines
      .filter((line) => line.billable)
      .reduce((sum, line) => sum.plus(line.amount ?? '0'), new Dec(0))
    expect(new Dec(issued.body.invoice.total).eq(billableTotal)).toBe(true)
  })

  it('keeps authorised premium overtime separate when the remaining hours are accepted unauthorised', async () => {
    const seeded = await seedUnauthorisedDay({
      n: 67903,
      authorisedSeconds: HOUR,
      unauthorisedSeconds: 2 * HOUR,
    })
    const agent = await acceptBeforeFinalApproval(app, seeded)
    const secondRunId = await runBilling(agent, seeded, 'pd679-partial-final-run')
    const lines = await liveLines(seeded.record.id)
    expect(lines).toHaveLength(2)
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({
        run_id: secondRunId,
        hour_class: 'regular',
        quantity_seconds: 10 * HOUR,
        amount: '25.0000',
        hold_reason: null,
        status: 'draft',
        billable: true,
      }),
      expect.objectContaining({
        run_id: secondRunId,
        hour_class: 'overtime',
        quantity_seconds: HOUR,
        hold_reason: null,
        status: 'draft',
        billable: true,
      }),
    ]))
    const repricedRegular = lines.find((line) => line.hour_class === 'regular')
    const repricedPremium = lines.find((line) => line.hour_class === 'overtime')
    expect(new Dec(repricedRegular?.unit_rate ?? '0').eq('2.5000')).toBe(true)
    expect(new Dec(repricedPremium?.unit_rate ?? '0').eq('3.7500')).toBe(true)
  })

  it('keeps accepted hours in the regular no-rate hold when no regular rate exists', async () => {
    const seeded = await seedUnauthorisedDay({
      n: 67905,
      unauthorisedSeconds: 2 * HOUR,
      billingReady: false,
    })
    const agent = await acceptBeforeFinalApproval(app, seeded)
    const secondRunId = await runBilling(agent, seeded, 'pd679-no-rate-final-run')

    const lines = await liveLines(seeded.record.id)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      run_id: secondRunId,
      hour_class: 'regular',
      quantity_seconds: 10 * HOUR,
      unit_rate: null,
      amount: null,
      hold_reason: 'no_rate',
      status: 'held',
      billable: false,
    })
  })

  it('restores the held twin when a later re-open is followed by a B-1 rerun', async () => {
    const seeded = await seedUnauthorisedDay({ n: 67904, unauthorisedSeconds: 2 * HOUR })
    const agent = await acceptBeforeFinalApproval(app, seeded)
    const acceptedRunId = await runBilling(agent, seeded, 'pd679-reopen-accepted-run')
    expect(await liveLines(seeded.record.id)).toEqual([
      expect.objectContaining({ run_id: acceptedRunId, hour_class: 'regular', quantity_seconds: 10 * HOUR }),
    ])

    // Re-open only the review item as a downstream legacy replay witness. The
    // client-final attendance and its classification remain frozen in place.
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'open', resolution_kind = NULL, resolution_ref = NULL,
              resolution_note = NULL, resolved_by = NULL, resolved_at = NULL, reason_code_id = NULL
        WHERE id = $1`,
      [seeded.queueItemId],
    )
    const reopenedRunId = await runBilling(agent, seeded, 'pd679-reopen-held-run')
    expect(reopenedRunId).not.toBe(acceptedRunId)
    expect(await liveLines(seeded.record.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        run_id: reopenedRunId,
        hour_class: 'regular',
        quantity_seconds: 8 * HOUR,
        status: 'draft',
        billable: true,
      }),
      expect.objectContaining({
        run_id: reopenedRunId,
        hour_class: 'overtime',
        quantity_seconds: 2 * HOUR,
        hold_reason: 'unauthorised_overtime',
        status: 'held',
        billable: false,
      }),
    ]))
  })
})
