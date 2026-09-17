import { SCOPE_LEVELS } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { P5_PERIOD_MAY, seedAccountingPeriodFixture, seedPayrollMonthFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row 1 (the runbook-1 clause):
 *
 *   > a failure leaves the row and a re-run inserts a new one (runbook 1)
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/payroll/runs` is unregistered, so the
 *   first start answers 404 in the envelope; the spec asserts the FUTURE 201.
 * - **Reaches the writer.** The failed row and the re-run's new row are the run
 *   service's outputs. The tie that forces the failure is seeded through phase 0's
 *   rule fixtures (the `tie-halts.spec.ts` shape), never a run row.
 * - **Golden not from the SUT.** No money. The re-entrancy contract is spec §1.1 PLAN
 *   (`spec.md:52-56`) and §2.1's `re-run after failure` (`spec.md:397`).
 * - **Negative control is reachable.** Two site-scope `pay_model` rules tie on
 *   `(scope_level, priority)`, so `AmbiguousRuleResolution` is a real halt the run can
 *   reach — not a hypothetical failure the spec invents.
 * - **Pins sourced.** `sequence + 1` and `resumed_from_run_id`: `spec.md:52-56`,
 *   `spec.md:397`; `payroll_run_version_slot` (the slot a re-run must not collide with):
 *   `0503:66-67`. 201/404: CONVENTIONS §4, PD-178, PD-191.
 * - **Tenancy probe.** The routes this file drives are the same `POST /api/payroll/runs`
 *   already probed in `run-lifecycle.spec.ts`; the by-id read here is `ownerPool`, not a
 *   route, so no second probe is added.
 */


describe('p5 gate · a failed run is retained and a re-run inserts a new row', () => {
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

  it('a tie halts the first run; the re-run inserts sequence+1 with resumed_from_run_id, and the failed row never moves (RED: route unregistered)', async () => {
    // The tie: two site-scope pay_model rules, priority 0, both matching — the exact
    // shape `gates/p0/tie-halts.spec.ts:76-178` proves the resolver refuses.
    //
    // A tie is PER SUBJECT (PD-377): the run resolves the rules for each live contract, so
    // the period must hold one — an empty period resolves nothing and would complete. The
    // orchestrator's P5-T05 review removed a run-side «empty-period preflight» that had made
    // this spec pass without a contract; the contract is the subject, seeded here at the
    // org's own site so the two site-scoped rules both match it. `classify: false` — a tie
    // halts before any bucket is read.
    const org = await seedOrgFixture()
    await seedPayrollMonthFixture({
      org,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const SITE = org.siteId
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETP5REENTRANT', 1),
      name: 'p5 re-entrant tie',
      rules: [
        {
          id: fixtureId('RULEP5REENTRANTA', 11),
          kind: 'pay_model',
          targeting: target('site', 'eq', SITE),
          scopeLevel: SCOPE_LEVELS.site,
          priority: 0,
          templateId: payModel.id,
          parameters: { enabled: true, salary: '600.0000' },
        },
        {
          id: fixtureId('RULEP5REENTRANTB', 12),
          kind: 'pay_model',
          targeting: target('site', 'eq', SITE),
          scopeLevel: SCOPE_LEVELS.site,
          priority: 0,
          templateId: payModel.id,
          parameters: { enabled: true, salary: '900.0000' },
        },
      ],
    })
    await activateSeededRuleSet(setId, { effectiveFrom: '2026-01-01' })

    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
    })

    const { agent } = await app.asStaff()
    const first = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-reentrant-first-1')
      .send({ accounting_period_id: period.id, version_kind: 'audit' })
    expect(first.status, first.text).toBe(201)

    const runId = (first.body as { run_id: string }).run_id
    const { rows: before } = await ownerPool().query<{ status: string; sequence: number }>(
      'SELECT status, sequence FROM payroll_run WHERE id = $1',
      [runId],
    )
    expect(['halted', 'failed'], 'the tie halts the run, it does not pick a winner').toContain(
      before[0]?.status,
    )
    const sequence = before[0]?.sequence ?? 0

    const rerun = await agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'p5-reentrant-second-1')
      .send({ accounting_period_id: period.id, version_kind: 'audit' })
    expect(rerun.status, rerun.text).toBe(201)
    const rerunId = (rerun.body as { run_id: string }).run_id
    expect(rerunId).not.toBe(runId)

    const { rows: resumed } = await ownerPool().query<{
      resumed_from_run_id: string | null
      sequence: number
    }>('SELECT resumed_from_run_id, sequence FROM payroll_run WHERE id = $1', [rerunId])
    expect(resumed[0]?.resumed_from_run_id).toBe(runId)
    expect(resumed[0]?.sequence, 'the new row takes the next version slot').toBe(sequence + 1)

    const { rows: after } = await ownerPool().query<{ status: string; sequence: number }>(
      'SELECT status, sequence FROM payroll_run WHERE id = $1',
      [runId],
    )
    expect(after[0], 'the failed row is retained as evidence, never mutated').toEqual(before[0])
  })
})
