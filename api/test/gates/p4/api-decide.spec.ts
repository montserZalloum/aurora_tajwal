import type { DecideMidnightPhResponse, ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity, type TestApp } from '../../support/app.js'

/**
 * `gate.md` §2, `gates/p4/api-decide.spec.ts`:
 *
 *   > decide: 422 without reason, 409 on a closed item, audited as sensitive.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/classification/midnight-ph/{item}/decide` is
 *   P4-T10's controller and is not registered yet: every request answers the router-miss 404
 *   and the FUTURE 422/200/409 pins fail. The sanity guard excludes 403/500; no assertion
 *   accepts a 404.
 * - **Reaches the writer.** The route is the writer; the fixtures seed the record, the day
 *   row, the open queue item and the reason code — subjects only.
 * - **Golden not from the SUT.** spec §4 (422 without reason, 409 when the item is closed,
 *   audited as sensitive) and PD-348 (append-only supersession).
 * - **Negative control is reachable.** The missing-reason request is the control: a route that
 *   defaulted a reason would answer 200 instead of 422.
 * - **Pins sourced.** spec §4, PD-348, CONVENTIONS §4 (one error envelope).
 * - **Tenancy probe (genuine).** The route addresses an entity-scoped row by id, so this file
 *   runs the probe: the SAME-entity request must REACH the handler (any status but 404 — today
 *   it 404s because P4-T10's controller is unregistered, which is the red), and a
 *   SECOND-legal-entity session (`seedSecondLegalEntity` + `app.asStaffOf`) against the first
 *   entity's item id must answer **404 in the error envelope**. The same-entity non-404
 *   assertion is what stops the currently unregistered route's generic 404 from satisfying the
 *   probe for free (ORCHESTRATION §2.5 A).
 */

function assertRouteSanity(response: { status: number; text: string }): void {
  expect([200, 404, 409, 422], response.text).toContain(response.status)
  expect(response.status, 'not a permission failure wearing the route gap\'s clothes').not.toBe(403)
  expect(response.status, 'a registered controller that throws is not a missing route').not.toBe(500)
}

async function seedItem(status: 'open' | 'resolved'): Promise<{
  recordId: string
  itemId: string
  reasonCodeId: string
  departmentId: string
}> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: '2026-05', hours: 8 })
  const record = await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: '2026-05-14',
    payableSeconds: 14 * 3600,
  })
  const item = await seedReviewQueueItemFixture({
    kind: 'midnight_ph_choice',
    subjectRef: { attendance_record_id: record.id },
    status,
    ...(status === 'resolved' ? { resolutionKind: 'candidate_chosen' } : {}),
  })
  const reasonCodeId = await seedReasonCode({ domain: 'attendance', code: 'MPHDECIDE' })

  await ownerPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ('RS-P4-API-DECIDE', default_legal_entity_id(), 'p4 api decide', 'system', 'draft', 1, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  await ownerPool().query(
    `INSERT INTO classification_run
       (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status, rule_set_id)
     VALUES ('CRUN-P4-API-DECIDE', default_legal_entity_id(), 'record', $1, '2026-05', 'manual',
             'running', 'RS-P4-API-DECIDE')`,
    [record.id],
  )
  await ownerPool().query(
    `INSERT INTO day_classification
       (id, legal_entity_id, attendance_record_id, employment_contract_id, person_id, entry_date,
        roster_seconds, roster_day_kind, actual_seconds, basic_seconds, overtime_seconds,
        rest_day_seconds, holiday_seconds, ph_allowance_seconds, authorised_overtime_seconds,
        unauthorised_overtime_seconds, midnight_split_applied, midnight_split_source, rule_set_id,
        rule_set_version, trace_id, classification_source, standard_day_applied,
        qualifies_as_worked_day, resolved_multipliers, midnight_decision_id, input_hash,
        computed_by_run_id)
     VALUES ('DC-API-DECIDE-' || $1, default_legal_entity_id(), $1, $2, $3, '2026-05-14'::date,
             43200, 'work', 50400, 28800, 21600, 0, 0, 0, 21600, 0, true, 'overtime_first',
             'RS-P4-API-DECIDE', 1, NULL, 'roster_comparison', false, true, '{}'::jsonb, NULL,
             'p4-api-decide-' || $1, 'CRUN-P4-API-DECIDE')`,
    [record.id, contract.id, person.id],
  )
  return { recordId: record.id, itemId: item.id, reasonCodeId, departmentId: org.openDepartmentId }
}

describe('P4 · POST /api/classification/midnight-ph/{item}/decide', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('422 without a reason — the choice is reason-mandatory', async () => {
    const { itemId } = await seedItem('open')
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/classification/midnight-ph/${itemId}/decide`)
      .set('Idempotency-Key', 'p4-t03-decide-no-reason')
      .send({ chosen_source: 'basic_first' })

    assertRouteSanity(response)
    expect(
      response.status,
      `a decide without a reason is 422 — got ${response.status} (${response.text})`,
    ).toBe(422)
    if (response.status !== 422) return
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBeTruthy()
  })

  it('200 with a reason: writes the decision and the reclassified row', async () => {
    const { itemId, reasonCodeId } = await seedItem('open')
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/classification/midnight-ph/${itemId}/decide`)
      .set('Idempotency-Key', 'p4-t03-decide-with-reason')
      .send({ chosen_source: 'basic_first', reason_code_id: reasonCodeId, note: 'قرار مُسبّب' })

    assertRouteSanity(response)
    expect(response.status).toBe(200)
    if (response.status !== 200) return
    const body = response.body as DecideMidnightPhResponse
    expect(body.decision.chosen_source).toBe('basic_first')
    expect(body.decision.superseded_at).toBeNull()
    expect(body.day_classification.midnight_split_source).toBe('basic_first')
  })

  it('409 on a closed item — a settled choice cannot be decided again in place', async () => {
    const { itemId, reasonCodeId } = await seedItem('resolved')
    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/classification/midnight-ph/${itemId}/decide`)
      .set('Idempotency-Key', 'p4-t03-decide-closed')
      .send({ chosen_source: 'basic_first', reason_code_id: reasonCodeId })

    assertRouteSanity(response)
    expect(response.status).toBe(409)
  })

  it('PeriodProposed leaves the decision and classification untouched; the same choice succeeds after withdrawClose', async () => {
    const { itemId, recordId, reasonCodeId, departmentId } = await seedItem('open')
    const period = await seedAccountingPeriodFixture({
      departmentId, yearMonth: '2026-05', status: 'proposed',
    })
    const { agent } = await app.asStaff()
    const body = { chosen_source: 'basic_first', reason_code_id: reasonCodeId, note: 'اختيار مسجل' }
    const refused = await agent
      .post(`/api/classification/midnight-ph/${itemId}/decide`)
      .set('Idempotency-Key', 'p4-t03-decide-proposed-refused')
      .send(body)
    expect(refused.status, refused.text).toBe(409)
    expect((refused.body as ErrorEnvelope).code).toBe('PeriodProposed')
    const untouched = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM midnight_ph_decision WHERE day_classification_id = $1',
      [`DC-API-DECIDE-${recordId}`],
    )
    expect(Number(untouched.rows[0]?.n ?? 0)).toBe(0)

    const withdrawn = await agent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'p4-t03-decide-proposed-withdraw')
      .send({ note: 'سحب اقتراح الإقفال لإتمام القرار' })
    expect(withdrawn.status, withdrawn.text).toBe(200)
    const retried = await agent
      .post(`/api/classification/midnight-ph/${itemId}/decide`)
      .set('Idempotency-Key', 'p4-t03-decide-proposed-retry')
      .send(body)
    expect(retried.status, retried.text).toBe(200)
  })

  it('a second legal entity sees the same by-id decision as an indistinguishable 404', async () => {
    const { itemId, reasonCodeId } = await seedItem('open')
    const second = await seedSecondLegalEntity()
    try {
      const own = await app.asStaff()
      const sameEntity = await own.agent
        .post(`/api/classification/midnight-ph/${itemId}/decide`)
        .set('Idempotency-Key', 'p4-t03-decide-tenancy-own')
        .send({ chosen_source: 'basic_first', reason_code_id: reasonCodeId })

      // STEP 1: the route must REACH its handler for the owning entity. Today it is
      // unregistered and answers 404, so this fails — which is what keeps the foreign 404
      // below from being satisfied by the router miss.
      expect(
        sameEntity.status,
        `the route has not reached a handler — got ${sameEntity.status} (${sameEntity.text})`,
      ).not.toBe(404)

      // STEP 2: the foreign entity's identical request must be a 404 in the error envelope.
      const foreign = await app.asStaffOf(second.id)
      const foreignResponse = await foreign.agent
        .post(`/api/classification/midnight-ph/${itemId}/decide`)
        .set('Idempotency-Key', 'p4-t03-decide-tenancy-foreign')
        .send({ chosen_source: 'basic_first', reason_code_id: reasonCodeId })
      expect(foreignResponse.status, 'a foreign entity sees 404, never 403').toBe(404)
      expect((foreignResponse.body as ErrorEnvelope).code).toBeTruthy()
    } finally {
      await second.cleanup()
    }
  })
})
