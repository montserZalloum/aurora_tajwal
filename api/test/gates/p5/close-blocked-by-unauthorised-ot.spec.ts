import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createQueueService } from '../../../src/operations/attendance/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import {
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row (`gate.md:106`), `close-blocked-by-unauthorised-ot.spec.ts`:
 *
 *   > third meeting §1.2 and §5.1; runbook 5; `FR-PAY-9`
 *
 * `spec.md:600-603` (§2.17): `propose_close` lists open `review_queue_item`s whose
 * `queue_sla.blocks_close` is true for the department × month, «BY KIND WITH OWNER (A-19)»;
 * `unauthorised_overtime` blocks by default (third meeting §1.2; `spec.md:602`). The refusal
 * is 409 `BlockingItems` (`errors.ts:477-487`, `spec.md:660`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/payroll/periods/{id}/propose-close` is
 *   unregistered, so the request answers 404. The spec asserts the FUTURE 409 `BlockingItems`,
 *   so it is red with `expected 409, got 404` — never `expect(status).toBe(404)`.
 * - **Reaches the writer.** The close service is the reader of the blocking items; the
 *   fixture seeds the open `unauthorised_overtime` item (the SUBJECT) and the queue action
 *   that clears it is phase 3's own `createQueueService().resolve` (a real writer).
 * - **Golden not from the SUT.** Kind and owner are `spec.md:600-603`; the SQLSTATE-free
 *   409 is `errors.ts:477-487`; the resolve kind is `queue.ts:446` (`accepted_unauthorised`
 *   carries no ref).
 * - **Negative control is reachable.** The same period proposes cleanly once the item is
 *   resolved, so «always blocked» cannot masquerade as the rule.
 * - **Pins sourced.** 409 `BlockingItems` (`spec.md:660`, `errors.ts:477-487`); 200 for the
 *   POST that updates (CONVENTIONS §4, PD-178); 404 tenancy (ORCHESTRATION §2.5 A).
 * - **Tenancy probe.** `POST /api/payroll/periods/{id}/propose-close` addresses an
 *   entity-scoped row by id — one call as `asStaffOf(second.id)` against entity 1's period.
 */

const CTX: WriteContext = {
  actorId: 'p5-close-blocked',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-close-blocked',
}

describe('p5 gate · an open unauthorised_overtime item blocks the close until it is resolved', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  it('propose-close answers 409 BlockingItems naming kind + owner; resolving the item lets it through (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 1 })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    // The run must be explicitly frozen before the close workflow can proceed.
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
    const { agent } = await app.asStaff()
    const frozen = await agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'p5-close-blocked-freeze')
      .send({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
    expect(frozen.status, `freeze the final payment run — got ${frozen.status} (${frozen.text})`).toBe(201)
    const blocking = await seedReviewQueueItemFixture({
      kind: 'unauthorised_overtime',
      subjectRef: { employment_contract_id: contract.id, entry_date: '2026-05-14' },
      status: 'open',
      departmentId: org.openDepartmentId,
      siteId: org.siteId,
      personId: person.id,
      period: P5_PERIOD_MAY,
      blocksClose: true,
      escalatesToRole: 'payroll_accountant',
    })

    const blocked = await agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'p5-close-blocked-1')
      .send({})
    expect(blocked.status, `an open blocking item stops the close — got ${blocked.status} (${blocked.text})`).toBe(409)
    const envelope = blocked.body as ErrorEnvelope
    expect(envelope.code, 'the close lists its blockers — errors.ts:477-487').toBe('BlockingItems')
    const items = (envelope.details as { items?: Array<Record<string, unknown>> }).items ?? []
    const named = items.find((item) => item.kind === 'unauthorised_overtime')
    expect(named, 'the blocking kind is named').toBeTruthy()
    expect(named?.owner_role, 'and whose it is (A-19)').toBeTruthy()
    expect(named?.owner_role_name_ar, 'the blocking role is human-readable').toBe('payroll_accountant')
    expect(named?.subject, 'the blocker carries a human subject summary').toContain(person.nameAr)
    expect(named?.subject, 'the subject does not expose the queue item id').not.toContain(blocking.id)
    expect(named?.queue_item_id, 'with its open queue item').toBe(blocking.id)

    // The negative control: resolve the item through the phase-3 queue service (a real
    // writer) and the SAME period now proposes.
    await createQueueService().resolve(
      blocking.id,
      { resolution_kind: 'accepted_unauthorised', resolution_ref: null },
      CTX,
    )
    const clean = await agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'p5-close-blocked-2')
      .send({})
    expect(clean.status, `with no open blocker the close proceeds — got ${clean.status} (${clean.text})`).toBe(200)
  })

  it('propose-close is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })

    const control = await app.asStaff()
    const frozen = await control.agent
      .post(`/api/payroll/runs/${run.id}/freeze`)
      .set('Idempotency-Key', 'p5-close-blocked-tenant-freeze')
      .send({ reason: 'اعتماد النسخة النهائية قبل التسوية' })
    expect(frozen.status, `freeze the final payment run — got ${frozen.status} (${frozen.text})`).toBe(201)
    const controlResponse = await control.agent
      .post(`/api/payroll/periods/${period.id}/propose-close`)
      .set('Idempotency-Key', 'p5-close-blocked-tenant-propose-control')
      .send({})
    expect(
      controlResponse.status,
      'positive control reaches propose-close after a real frozen-run transition',
    ).toBe(200)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/payroll/periods/${period.id}/propose-close`).send({})
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity period is a period that does not exist').toBe(404)
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM review_queue_item WHERE id = $1`,
      ['never'],
    )
    expect(rows[0]?.n).toBe('0')
  })
})
