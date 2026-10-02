import { describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { seedReviewQueueItemFixture } from '../../fixtures/p3/index.js'
import { dayOf } from '../../fixtures/inout/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { collectBlockers } from '../../../src/money/payroll/close/support.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'
import { createTestApp } from '../../support/app.js'

/**
 * `gates/inout/conflict-money.spec.ts` — PD-673 §10's `held_by_item_id` promise and WS-C's money
 * consequences: a conflict HALTS ONE PERSON'S slip, and the MONTH CLOSE is blocked by it in a
 * way money CANNOT wave through.
 *
 * ## Why the witness asserts on the observable today, not on a new queue kind
 * PD-673 R7 introduces `segment_conflict` as a queue kind. It does not exist: `QUEUE_KINDS`
 * (`packages/contracts/src/attendance/enums.ts:204-241`) has no such member, so
 * `seedReviewQueueItemFixture` would reject it at the CHECK constraint and every assertion
 * downstream would be measuring a fixture refusal rather than a missing behaviour. The brief
 * anticipates exactly this and asks for the observable-today form, which is also the more
 * honest one: **today, an open blocking item for person P changes nothing about P's payslip.**
 *
 * The stand-in kind is `cross_contract_overlap` — the only EXISTING per-person kind that both
 * (a) carries a `person_id` in its `subject_ref` and (b) is in `QUEUE_KINDS_BLOCKING_CLOSE`
 * (`queue_sla.ts:90-97`). It is a conflict about one person's one day, which is the shape a
 * `segment_conflict` item will have, so the money behaviour pinned here is the behaviour WS-C
 * has to reproduce.
 *
 * ## Why the cohort is a control, not a detail
 * The rule is PER PERSON. A witness that only asserts "P is halted" passes just as well when
 * the entire run fails, which is a different (and much larger) regression. So a second worker
 * shares the run, and their slip must be `completed` while P's is not.
 */

const CTX: WriteContext = {
  actorId: 'wsa-wit-conflict-money',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsa-wit-conflict-money',
}

const PERIOD = P5_PERIOD_MAY
const ENTRY_DATE = dayOf(PERIOD, 12)

type PeriodRow = { id: string; legal_entity_id: string; department_id: string; year_month: string }

describe('PD-673 · a conflict halts ONE slip and BLOCKS the close (flips in WS-C)', () => {
  it.fails('PD-673 xfail (flips in WS-C): an open per-person conflict HALTS that person’s slip while every other worker in the same run computes normally', async () => {
    await seedPayrollRuleLayer()

    // Two payroll-complete workers in ONE period, ONE department — so one accounting period
    // and one run cover both. `seedPayrollMonthFixture` (not the bare attendance world) is
    // what actually produces a payslip: classification and coverage included.
    const conflicted = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
    })
    const control = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      org: conflicted.org,
      departmentId: conflicted.department.id,
    })

    // The open blocking item on P only.
    const item = await seedReviewQueueItemFixture({
      kind: 'cross_contract_overlap',
      subjectRef: { person_id: conflicted.person.id, entry_date: ENTRY_DATE },
      personId: conflicted.person.id,
      departmentId: conflicted.department.id,
      siteId: conflicted.org.siteId,
      period: PERIOD,
      status: 'open',
      blocksClose: true,
    })
    expect(item, 'the conflict item must be open for the rest of this file to mean anything').toBeTruthy()

    const period = await seedAccountingPeriodFixture({
      departmentId: conflicted.department.id,
      yearMonth: PERIOD,
    })

    const run = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    const { rows: slips } = await ownerPool().query<{
      person_id: string
      status: string
      halt_reason: string | null
      id: string
    }>(
      `SELECT id, person_id, status, halt_reason FROM payslip WHERE payroll_run_id = $1`,
      [run.run_id],
    )
    const conflictedSlip = slips.find((slip) => slip.person_id === conflicted.person.id)
    const controlSlip = slips.find((slip) => slip.person_id === control.person.id)

    // The cohort assertion comes FIRST on purpose: it proves the run really produced two
    // slips, so a `halted` reading on P cannot be an artefact of a run that computed nothing.
    expect(
      slips.length,
      'both workers must land a payslip in the same run, or the per-person halt below is ' +
        'being measured against a run that computed nothing at all',
    ).toBeGreaterThanOrEqual(2)

    // PD-673 §10 — a held segment is held BY an item, and money that depends on a contested
    // day is not paid until the contest is settled. Today the run's coverage verdict never
    // consults the queue, so P's slip computes and pays as though nothing were open.
    expect(
      conflictedSlip?.status,
      'PD-673 §10 — an open per-person conflict must HALT that person’s payslip. Today ' +
        'nothing in the run consults review_queue_item, so the slip computes and pays',
    ).toBe('halted')

    // The control is what makes this a per-person rule rather than a blanket one.
    expect(
      controlSlip?.status,
      'the halt is PER PERSON — a conflict on P must not stop the rest of the cohort, or ' +
        'this is a run-wide failure and the whole payroll is late',
    ).toBe('completed')

    // A halted slip must not carry a computed basic line — that is the whole money claim.
    expect(
      conflictedSlip,
      'the conflicted worker’s slip must exist in order to be halted',
    ).toBeDefined()
    const lines = await payslipLines(conflictedSlip!.id)
    expect(
      lines.find((line) => line.line_type === 'basic'),
      'PD-673 §10 — a halted slip pays nothing: no `basic` line may be written for the ' +
        'contested worker',
    ).toBeUndefined()
  })

  it('PD-673 guard: an override for a money conflict is REFUSED outright today — the close stays blocked, but only because a kind-specific guard refuses the request, not because the waive set excludes money', async () => {
    await seedPayrollRuleLayer()

    const conflicted = await seedPayrollMonthFixture({
      period: PERIOD, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
    })

    const item = await seedReviewQueueItemFixture({
      kind: 'cross_contract_overlap',
      subjectRef: { person_id: conflicted.person.id, entry_date: ENTRY_DATE },
      personId: conflicted.person.id,
      departmentId: conflicted.department.id,
      siteId: conflicted.org.siteId,
      period: PERIOD,
      status: 'open',
      blocksClose: true,
    })

    const period = await seedAccountingPeriodFixture({
      departmentId: conflicted.department.id,
      yearMonth: PERIOD,
    })
    // `seedAccountingPeriodFixture` hands back only the id, and `collectBlockers` needs the
    // period's own tenancy — read rather than guessed, so the probe is scoped exactly as the
    // close itself scopes it.
    const { rows: periodRows } = await ownerPool().query<PeriodRow>(
      `SELECT id, legal_entity_id, department_id, year_month::text AS year_month
         FROM accounting_period WHERE id = $1`,
      [period.id],
    )
    const periodRow = periodRows[0]!
    expect(periodRow, 'the accounting period must exist').toBeDefined()

    // `collectBlockers` takes a `Tx`, so the probe runs on a checked-out client rather than
    // the pool — the same connection discipline the close itself uses.
    const client = await ownerPool().connect()
    let app: Awaited<ReturnType<typeof createTestApp>> | undefined
    try {
    // BEFORE anything: the open item blocks the close.
    const before = await collectBlockers(client, periodRow)
    expect(
      before.map((blocker) => blocker.queue_item_id),
      'the open blocking item must hold the close shut',
    ).toContain(item.id)

    // The real waive route, not a hand-written `override` row: `POST
    // /api/payroll/periods/{id}/override-blocker` (PD-460) is the production path that would
    // write the `approved` row `overriddenQueueItemIds` reads.
    //
    // IT REFUSES, with 409 `CrossContractOverlapUnresolved`. That is a DIFFERENT mechanism from
    // the one PD-673 §10 relies on: this is a per-KIND guard on the route, not the general
    // rule that `block_payroll`/`block_billing` sit outside the overridable set. WS-C must not
    // assume the waive set already protects a `segment_conflict` item — the property is true
    // for THIS kind because someone wrote a kind-specific refusal for it, and a new kind
    // inherits nothing.
    // The app is booted HERE, not in `beforeAll`, and only after this file's own fixture
    // writes are done. Booting it earlier registers the `attendance_sheet_change` hook, and
    // that hook stamps `approval_instance.started_by = 'p5-fixture'` — a literal that
    // `p5User()` never writes as an id, so every `seedPayrollMonthFixture` in the file dies
    // on `approval_instance_started_by_fkey`. That is a fixture error wearing the witness's
    // clothes, and it is nondeterministic, so it is avoided structurally rather than retried.
    app = await createTestApp()
    const { agent } = await app.asStaff()
    const waived = await agent.post(`/api/payroll/periods/${periodRow.id}/override-blocker`)
      .send({ queue_item_id: item.id, reason_code_id: null, note: 'تجاوز مبرر' })

    expect(
      waived.status,
      'PD-673 §10 — a money conflict must not be waivable. For this kind the route refuses ' +
        'the request outright (409 CrossContractOverlapUnresolved) and the close stays shut',
    ).toBe(409)

    // Nothing was written, so the blocker is still standing.
    const after = await collectBlockers(client, periodRow)
    expect(
      after.map((blocker) => blocker.queue_item_id),
      'a refused override must leave the close blocked — no `approved` row, no waiver',
    ).toContain(item.id)
    } finally {
      client.release()
      await app?.close()
    }
  })
})
