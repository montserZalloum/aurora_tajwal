import {
  payrollRunResponseSchema,
  startPayrollRunResponseSchema,
  type ErrorEnvelope,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRunFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row 1:
 *
 *   > snapshots written at start; a failure leaves the row and a re-run inserts a new
 *   > one (runbook 1); diff reasons closed enum; replayed start returns the same run
 *
 * (This file owns the first clause; `run-reentrant-new-row`, `run-diff-reasons` and
 * `idempotent-start` own the rest.)
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/payroll/runs` is unregistered, so the
 *   request answers `404` in the one error envelope. The spec asserts the FUTURE 201,
 *   which fails today with `expected 201, got 404` — never an `expect(status).toBe(404)`.
 * - **Reaches the writer.** The `payroll_run` row and the `payroll_input_snapshot` are
 *   the run service's outputs; the fixture seeds only the accounting period (and, for
 *   the tenancy probe, a run row the probe addresses). No assertion reads a column the
 *   fixture wrote.
 * - **Golden not from the SUT.** No money. Shapes are parsed with the contracts'
 *   `startPayrollRunResponseSchema` / `payrollRunResponseSchema`; the snapshot's
 *   `content_hash`, `storage_key` and `row_counts` are spec §1.1's `payroll_input_snapshot`
 *   columns (`spec.md:59-63`), migration 0503.
 * - **Negative control is reachable.** A CLOSED accounting period exists for the 409
 *   case, and a real run id exists for the tenancy probe.
 * - **Pins sourced.** 201 for a POST that creates and 200 otherwise: CONVENTIONS §4 +
 *   PD-178. 409 `PeriodClosed` for a closed period: spec §4 (`spec.md:652`). 404 (never
 *   403) in the envelope for a foreign entity's id: ORCHESTRATION §2.5 A, PD-191.
 * - **Tenancy probe.** `GET /api/payroll/runs/{id}` — ONE call as
 *   `asStaffOf(second.legalEntityId)` against entity 1's id, asserting 404 in the
 *   envelope, with a same-entity control first.
 */

describe('p5 gate · run lifecycle', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    // legal_entity survives truncateAll() (setup.ts:57) — cleanup() is self-sufficient.
    await second?.cleanup()
    await app?.close()
  })

  it('POST /api/payroll/runs starts a run and writes the input snapshot at start (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })

    const { agent } = await app.asStaff()
    const response = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-run-lifecycle-start-1')
      .send({ accounting_period_id: period.id, version_kind: 'audit' })

    expect(response.status, response.text).toBe(201)
    const started = startPayrollRunResponseSchema.parse(response.body)
    expect(started.run_id).toBeTruthy()

    const runResponse = await agent.get(`/api/payroll/runs/${started.run_id}`)
    expect(runResponse.status, runResponse.text).toBe(200)
    const run = payrollRunResponseSchema.parse(runResponse.body)
    expect(['queued', 'running', 'completed', 'halted']).toContain(run.run.status)
    expect(run.input_snapshot_id, 'the snapshot is taken at start (AD-2)').toBeTruthy()

    const { rows } = await ownerPool().query<{
      content_hash: string
      storage_key: string
      row_counts: Record<string, number>
    }>(
      `SELECT content_hash, storage_key, row_counts FROM payroll_input_snapshot
        WHERE payroll_run_id = $1`,
      [started.run_id],
    )
    expect(rows[0]?.content_hash, 'the snapshot records its content hash').toBeTruthy()
    expect(rows[0]?.storage_key, 'and the object-store key it was written to').toBeTruthy()
    expect(typeof rows[0]?.row_counts, 'and per-table row counts').toBe('object')
  })

  it('answers 409 on a closed period (RED: route unregistered)', async () => {
    const org = await seedOrgFixture()
    const closed = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'closed',
    })

    const { agent } = await app.asStaff()
    const response = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-run-lifecycle-closed-1')
      .send({ accounting_period_id: closed.id, version_kind: 'audit' })

    expect(response.status, `expected 409 PeriodClosed — got ${response.status} (${response.text})`).toBe(409)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('PeriodClosed')
  })

  it('GET /api/payroll/runs/{id} is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({
      accountingPeriodId: period.id,
      versionKind: 'audit',
    })

    // POSITIVE CONTROL FIRST: the same request as an entity-1 session. Red today
    // because the route is unregistered — the sanctioned red for this wave.
    const control = await app.asStaff()
    const controlResponse = await control.agent.get(`/api/payroll/runs/${run.id}`)
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T05 lands',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get(`/api/payroll/runs/${run.id}`)
    expect(response.status, 'never 403 — a permission failure wearing 404s clothes (PD-164)').not.toBe(403)
    expect(response.status, 'a foreign-entity row is a row that does not exist').toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(Object.keys(envelope).toSorted()).toEqual([
      'code',
      'details',
      'message_ar',
      'message_en',
      'trace_id',
    ])
  })
})
