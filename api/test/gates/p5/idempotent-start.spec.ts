import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row 1 (the replayed-start clause); spec §2.1:
 *
 *   > Idempotency: `start_run` carries `Idempotency-Key`; a replay returns the
 *   > existing run.
 *
 * (Header shape and the claim-then-run mechanics are
 * `gates/p0/idempotency.spec.ts:7-31`'s.)
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/payroll/runs` is unregistered, so the
 *   first start answers 404 in the envelope; the spec asserts the FUTURE 201.
 * - **Reaches the writer.** Both `payroll_run` rows are the run service's output; the
 *   fixture seeds only the rule layer, the org and the accounting period.
 * - **Golden not from the SUT.** No money. `sequence 2` is the second version slot
 *   (`0503:66-67`'s `payroll_run_version_slot`), not a number read from a response.
 * - **Negative control is reachable.** The second key is genuinely different, so a
 *   second row is genuinely allowed — a replay that always returned one row would fail
 *   the second assertion.
 * - **Pins sourced.** `Idempotency-Key` and the replay contract: spec §2.1
 *   (`spec.md:402`), CONVENTIONS §4. `sequence 2`: `spec.md:52-56`, `0503:66-67`.
 *   One row: INV-9/the idempotency contract.
 * - **Tenancy probe.** The route is the same `POST /api/payroll/runs` probed in
 *   `run-lifecycle.spec.ts`; this file's reads are `ownerPool`.
 */

const KEY = '01JAHP5IDEMPOTENTSTART0001'

describe('p5 gate · starting a run twice with one Idempotency-Key', () => {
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

  it('replays the same run, keeps one row, and starts a second row for a different key (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })
    const body = { accounting_period_id: period.id, version_kind: 'audit' }

    const { agent } = await app.asStaff()
    const first = await agent.post('/api/payroll/runs').set('Idempotency-Key', KEY).send(body)
    expect(first.status, first.text).toBe(201)

    const replay = await agent.post('/api/payroll/runs').set('Idempotency-Key', KEY).send(body)
    expect(replay.status, replay.text).toBe(201)
    expect(replay.body, 'a replay returns the stored response, not another run').toEqual(first.body)

    const { rows: one } = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM payroll_run WHERE accounting_period_id = $1',
      [period.id],
    )
    expect(one[0]?.n, 'one key, one row').toBe('1')

    const other = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', `${KEY}-OTHER`)
      .send(body)
    expect(other.status, other.text).toBe(201)
    expect((other.body as { run_id: string }).run_id).not.toBe(
      (first.body as { run_id: string }).run_id,
    )

    const { rows: two } = await ownerPool().query<{ sequence: number }>(
      'SELECT sequence FROM payroll_run WHERE accounting_period_id = $1 ORDER BY sequence',
      [period.id],
    )
    expect(two.map((row) => row.sequence), 'the new key opens the next version slot').toEqual([1, 2])
  })
})
