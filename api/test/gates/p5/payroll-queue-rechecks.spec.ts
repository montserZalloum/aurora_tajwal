import { readPayrollInputs } from '../../../src/money/payroll/run/inputs.js'
import type { MeasuredQueueKind } from '@tajwal/contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  createAdvanceReconciliationService,
  createAdvanceRecoveryService,
  createCycleWindowBreachDetector,
  createDuplicateDetector,
  createPayrollOverrideService,
  createPayrollRunService,
} from '../../../src/money/payroll/index.js'
import { registerPayrollQueueRechecks } from '../../../src/money/payroll/queue-rechecks/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { missingQueueRechecks, recheckQueueItems, whenQueueRecheckIdle } from '../../../src/operations/attendance/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { loadPayrollReasonCodes } from '../../../db/seed/p5/reason-codes.js'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { defaultLegalEntityId, seedPersonFixture } from '../../fixtures/p1/index.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { seedAttendanceRecordFixture, seedReviewQueueItemFixture, supersedeActiveSystemRuleSetFixture } from '../../fixtures/p3/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedAdvanceFixture,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
  seedTaxBracketsFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { raiseQueueItems } from '../../../src/operations/attendance/cleaning/review-queue-writer.js'
import { inTransaction } from '../../../src/platform/db/tx.js'

/**
 * The payroll owner's queue re-checks (`money/payroll/queue-rechecks/`, registered against
 * `operations/attendance/queues/auto-close.ts`). Per kind: the item is raised through the
 * kind's REAL raiser, a re-check while the condition still holds leaves it open (the negative
 * control), the data is corrected, and `recheckQueueItems({kinds})` closes it as the system
 * (`condition_cleared`, `resolved_by = 'system'`, an Arabic note naming the numbers).
 *
 * `cross_statement_duplicate`'s raise condition — one record on payable lines of two slips —
 * is forbidden by 0504's `payslip_line_one_payable_per_record`, so no product path reaches it.
 * Its case drops that index for the duration of the case (on this worker's own clone) so the
 * detector's real read can see a duplicate, and restores it in `finally`.
 *
 * PD-147: tables are truncated before each test, so each case builds its world inside ONE `it()`.
 */

const CTX: WriteContext = {
  actorId: 'p5-queue-recheck',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-queue-recheck',
}

type ItemRow = {
  id: string
  status: string
  resolution_kind: string | null
  resolved_by: string | null
  resolution_note: string | null
}

async function itemsOf(kind: MeasuredQueueKind, where = 'TRUE', values: unknown[] = []): Promise<ItemRow[]> {
  const { rows } = await ownerPool().query<ItemRow>(
    `SELECT id, status, resolution_kind, resolved_by, resolution_note
       FROM review_queue_item WHERE kind = $1 AND (${where}) ORDER BY detected_at, id`,
    [kind, ...values],
  )
  return rows
}

async function soleItem(kind: MeasuredQueueKind, where = 'TRUE', values: unknown[] = []): Promise<ItemRow> {
  const rows = await itemsOf(kind, where, values)
  expect(rows, `exactly one ${kind} item`).toHaveLength(1)
  return rows[0]!
}

async function itemById(id: string): Promise<ItemRow> {
  const { rows } = await ownerPool().query<ItemRow>(
    `SELECT id, status, resolution_kind, resolved_by, resolution_note FROM review_queue_item WHERE id = $1`,
    [id],
  )
  return rows[0]!
}

function expectSystemClosed(row: ItemRow, label: string): void {
  expect(row, label).toMatchObject({ status: 'resolved', resolution_kind: 'condition_cleared', resolved_by: 'system' })
  expect(row.resolution_note, `${label} — the closure carries an Arabic note`).toMatch(/[؀-ۿ]/)
}

function expectOpen(row: ItemRow, label: string): void {
  expect(row.status, label).not.toBe('resolved')
  expect(row.resolution_kind, label).toBeNull()
}

async function startRun(accountingPeriodId: string): Promise<string> {
  const run = await createPayrollRunService().start({ accounting_period_id: accountingPeriodId, version_kind: 'payment' }, CTX)
  return run.run_id
}

async function personNet(runId: string, personId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ net: string }>(
    `SELECT COALESCE(SUM(net), 0)::text AS net FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
    [runId, personId],
  )
  return Number(rows[0]?.net ?? '0')
}

/** May with 4 worked days on a 3,000 SS wage: the employee share outweighs the pay (INV-12). */
async function seedNegativeNetMonth() {
  await seedPayrollRuleLayer()
  await loadPayrollReasonCodes()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    workedDays: [4, 5, 6, 7],
    ssRegisteredWage: '3000.0000',
    ssEnrolled: true,
  })
  const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
  const runId = await startRun(period.id)
  expect(await personNet(runId, month.person.id), 'the source run reaches INV-12 negative').toBeLessThan(0)
  return { month, period }
}

/** Takes the person out of social security: the SS share that made the net negative is gone. */
async function clearSsShare(personId: string): Promise<void> {
  await ownerPool().query(`UPDATE person SET ss_enrolled = false WHERE id = $1`, [personId])
}

/**
 * Supersedes the active system set with a copy whose `rest_proration` rules carry
 * `nominal_day_hours` — the configuration correction a re-run then prices. `version` keeps
 * each successive set's fixture id distinct.
 */
async function supersedeNominalDayHours(hours: number, version: number): Promise<void> {
  const { rows } = await ownerPool().query<{
    kind: RuleSpec['kind']
    targeting: RuleSpec['targeting']
    priority: number
    scope_level: RuleSpec['scopeLevel']
    template_id: string
    parameters: Record<string, unknown>
  }>(
    `SELECT r.kind, r.targeting, r.priority, r.scope_level, r.template_id, r.parameters
       FROM rule r JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.kind = 'system' AND s.status = 'active'
      ORDER BY r.kind, r.priority`,
  )
  await supersedeActiveSystemRuleSetFixture(
    rows.map((row, index) => ({
      id: `RECHECK-RULE-V${version}-${index + 1}`,
      kind: row.kind,
      targeting: row.targeting,
      priority: row.priority,
      scopeLevel: row.scope_level,
      templateId: row.template_id,
      parameters: row.kind === 'rest_proration' ? { ...row.parameters, nominal_day_hours: hours } : row.parameters,
    })),
    { version },
  )
}

async function readerContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: CTX.actorId,
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.advance.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: P5_PERIOD_MAY,
  }
}

describe('payroll queue re-checks — a measured payroll item closes when its condition is gone', () => {
  beforeAll(() => {
    registerPayrollQueueRechecks()
  })

  it('registers a real re-check for every payroll measured kind', () => {
    expect(missingQueueRechecks().filter((kind) => PAYROLL_KINDS.includes(kind))).toEqual([])
  })

  it('pricing reads classifier quantities even when queue evidence carries different seconds', async () => {
    const { month, period } = await seedNegativeNetMonth()
    const run = (await ownerPool().query('SELECT id FROM payroll_run WHERE accounting_period_id = $1 ORDER BY sequence DESC LIMIT 1', [period.id])).rows[0].id
    const before = (await readPayrollInputs(run)).find((input) => input.contract.id === month.contract.id)!
    const measured = (await ownerPool().query(`SELECT sum(actual_seconds)::int AS actual, sum(unauthorised_overtime_seconds)::int AS unauthorised
      FROM day_classification WHERE employment_contract_id = $1 AND to_char(entry_date, 'YYYY-MM') = $2`, [month.contract.id, P5_PERIOD_MAY])).rows[0]
    expect(before.rollup.actualSeconds).toBe(measured.actual)
    expect(before.rollup.unauthorisedOvertimeSeconds).toBe(measured.unauthorised)
    const record = (await ownerPool().query(`SELECT entry_date::text AS entry_date FROM attendance_record WHERE employment_contract_id = $1 ORDER BY entry_date LIMIT 1`, [month.contract.id])).rows[0]
    await seedReviewQueueItemFixture({
      kind: 'unauthorised_overtime', subjectRef: { employment_contract_id: month.contract.id, entry_date: record.entry_date },
      evidence: { unauthorised_seconds: 999999, authorised_seconds: 888888 },
      personId: month.person.id, departmentId: month.department.id, period: P5_PERIOD_MAY,
    })
    const after = (await readPayrollInputs(run)).find((input) => input.contract.id === month.contract.id)!
    expect(after.rollup).toEqual(before.rollup)
    expect(await personNet(await startRun(period.id), month.person.id)).toBe(await personNet(run, month.person.id))
  })

  it('negative_net: stays open while the re-run net is negative; closes once a re-run prices it ≥ 0', async () => {
    const { month, period } = await seedNegativeNetMonth()
    const item = await soleItem('negative_net', `person_id = $2`, [month.person.id])
    expectOpen(item, 'raised by the run')

    expect(await recheckQueueItems({ kinds: ['negative_net'] })).toBe(0)
    expectOpen(await itemById(item.id), 'negative control — the net is still negative')

    await clearSsShare(month.person.id)
    const rerun = await startRun(period.id)
    expect(await personNet(rerun, month.person.id), 'the re-run prices the month non-negative').toBeGreaterThanOrEqual(0)

    // A halted slip is a net-0 placeholder (`persistHaltedSlip`): its zero measured nothing.
    const { rows: slips } = await ownerPool().query<{ id: string; net: string }>(
      `SELECT id, net::text AS net FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [rerun, month.person.id],
    )
    await ownerPool().query(
      `UPDATE payslip SET status = 'halted', halt_reason = 'pay_model_error', net = 0 WHERE id = ANY($1::text[])`,
      [slips.map((slip) => slip.id)],
    )
    expect(await recheckQueueItems({ kinds: ['negative_net'] })).toBe(0)
    expectOpen(await itemById(item.id), 'negative control — a halted placeholder slip is not a measurement')
    for (const slip of slips) {
      await ownerPool().query(`UPDATE payslip SET status = 'computed', halt_reason = NULL, net = $2 WHERE id = $1`, [slip.id, slip.net])
    }

    expect(await recheckQueueItems({ kinds: ['negative_net'] })).toBe(1)
    const closed = await itemById(item.id)
    expectSystemClosed(closed, 'the stale negative_net closes')
    expect(closed.resolution_note).toContain(P5_PERIOD_MAY)
  })

  it('negative_net: a finished payroll run schedules the re-check itself — no sweep needed', async () => {
    const { month, period } = await seedNegativeNetMonth()
    const item = await soleItem('negative_net', `person_id = $2`, [month.person.id])
    await clearSsShare(month.person.id)
    const previous = process.env.QUEUE_RECHECK_SWEEP_DISABLED
    process.env.QUEUE_RECHECK_SWEEP_DISABLED = '0'
    try {
      const rerun = await startRun(period.id)
      expect(await personNet(rerun, month.person.id)).toBeGreaterThanOrEqual(0)
      await whenQueueRecheckIdle()
    } finally {
      process.env.QUEUE_RECHECK_SWEEP_DISABLED = previous
    }
    expectSystemClosed(await itemById(item.id), 'notifyRunFinished → scheduleQueueRecheck closed it')
  })

  it('negative_net: a decision still in flight (a proposed override) keeps the item open even at net ≥ 0', async () => {
    const { month, period } = await seedNegativeNetMonth()
    const item = await soleItem('negative_net', `person_id = $2`, [month.person.id])
    const { rows: reasons } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE system_key = 'payroll.negative_net.employer_absorbs' AND domain = 'payroll'`,
    )
    const { rows: nets } = await ownerPool().query<{ net: string }>(
      `SELECT SUM(net)::text AS net FROM payslip WHERE person_id = $1 AND period_ref = $2`,
      [month.person.id, P5_PERIOD_MAY],
    )
    await createPayrollOverrideService().propose(
      {
        subject: { person_id: month.person.id, period_ref: P5_PERIOD_MAY },
        applied_value: nets[0]!.net.replace('-', ''),
        reason_code_id: reasons[0]!.id,
        decision: 'employer_absorbs',
        note: 'قرار قيد الاعتماد',
      },
      CTX,
    )

    await clearSsShare(month.person.id)
    const rerun = await startRun(period.id)
    expect(await personNet(rerun, month.person.id)).toBeGreaterThanOrEqual(0)

    expect(await recheckQueueItems({ kinds: ['negative_net'] })).toBe(0)
    expectOpen(await itemById(item.id), 'a proposed BR-9e decision is in flight — the system does not pre-empt it')
  })

  it('negative_net: the override screen reads the slot\'s CURRENT run — a payment run that priced the month ≥ 0 wins over a later-numbered audit run', async () => {
    const { month, period } = await seedNegativeNetMonth()
    // Three audit versions while the net is still negative: audit sequence 3 > payment's.
    for (let i = 0; i < 3; i += 1) {
      await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'audit' }, CTX)
    }
    await clearSsShare(month.person.id)
    const payment = await startRun(period.id)
    expect(await personNet(payment, month.person.id)).toBeGreaterThanOrEqual(0)
    const { rows: sequences } = await ownerPool().query<{ version_kind: string; sequence: number }>(
      `SELECT version_kind, max(sequence)::int AS sequence FROM payroll_run
        WHERE accounting_period_id = $1 GROUP BY version_kind ORDER BY version_kind`,
      [period.id],
    )
    expect(sequences).toEqual([
      { version_kind: 'audit', sequence: 3 },
      { version_kind: 'payment', sequence: 2 },
    ])

    const { rows: reasons } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE system_key = 'payroll.negative_net.employer_absorbs' AND domain = 'payroll'`,
    )
    await expect(
      createPayrollOverrideService().propose(
        {
          subject: { person_id: month.person.id, period_ref: P5_PERIOD_MAY },
          applied_value: '10.0000',
          reason_code_id: reasons[0]!.id,
          note: 'قرار على صافٍ لم يعد سالباً',
        },
        CTX,
      ),
      'the current payment run is non-negative: there is no negative net to decide',
    ).rejects.toMatchObject({ status: 409 })

    expect(await recheckQueueItems({ kinds: ['negative_net'] })).toBe(1)
  })

  it('tax_brackets_missing: closes when brackets cover the period; a recurrence after that raises a NEW item', async () => {
    await seedPayrollRuleLayer({ taxBrackets: false })
    await seedTaxBracketsFixture({ empty: true })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    await startRun(period.id)
    const item = await soleItem('tax_brackets_missing')

    expect(await recheckQueueItems({ kinds: ['tax_brackets_missing'] })).toBe(0)
    expectOpen(await itemById(item.id), 'negative control — still no bracket for the period')

    await seedTaxBracketsFixture()
    expect(await recheckQueueItems({ kinds: ['tax_brackets_missing'] })).toBe(1)
    expectSystemClosed(await itemById(item.id), 'brackets now cover May')

    // The brackets disappear again: the next run must raise a fresh item, not hide behind the
    // system-closed one.
    await ownerPool().query(`DELETE FROM income_tax_bracket WHERE legal_entity_id = default_legal_entity_id()`)
    await startRun(period.id)
    const all = await itemsOf('tax_brackets_missing')
    expect(all, 'a recurrence raises a second item').toHaveLength(2)
    expectOpen(all.find((row) => row.id !== item.id)!, 'the recurrence is open')
  })

  it('negative_rest_gap: closes when the re-run gap is no longer negative; a recurrence raises a NEW item', async () => {
    // 26 pattern days × 8 h = 208 h of roster against a 6 h × 31 = 186 h nominal: negative gap.
    await seedPayrollRuleLayer({ parameters: { rest_proration: { nominal_day_hours: 6 } } })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    await startRun(period.id)
    const item = await soleItem('negative_rest_gap', `person_id = $2`, [month.person.id])
    const stored = await ownerPool().query<{ subject_ref: unknown }>(
      `SELECT subject_ref FROM review_queue_item WHERE id = $1`,
      [item.id],
    )
    expect(stored.rows[0]!.subject_ref, 'the subject the raiser measures is stored — never `{}`').toEqual({
      employment_contract_id: month.contract.id,
      period: P5_PERIOD_MAY,
    })

    expect(await recheckQueueItems({ kinds: ['negative_rest_gap'] })).toBe(0)
    expectOpen(await itemById(item.id), 'negative control — the current run still has the negative gap')

    await supersedeNominalDayHours(5, 3)
    await startRun(period.id)
    const measuredGap = (await ownerPool().query(`SELECT re.unclamped_gap_seconds FROM rest_entitlement re
      JOIN payslip p ON p.id = re.payslip_id JOIN payroll_run r ON r.id = p.payroll_run_id
      WHERE p.employment_contract_id = $1 ORDER BY r.sequence DESC LIMIT 1`, [month.contract.id])).rows[0].unclamped_gap_seconds
    expect((await ownerPool().query('SELECT evidence FROM review_queue_item WHERE id = $1', [item.id])).rows[0].evidence.unclamped_gap_seconds).toBe(Number(measuredGap))

    // The nominal day corrected to 8 h (248 h ≥ 208 h) and the month re-run.
    await supersedeNominalDayHours(8, 4)
    await startRun(period.id)
    // The item's own contract has no slip in the re-run (voided, dropped): not measured.
    await ownerPool().query(
      `UPDATE review_queue_item SET subject_ref = jsonb_set(subject_ref, '{employment_contract_id}', '"RESTGAP-GONE"') WHERE id = $1`,
      [item.id],
    )
    expect(await recheckQueueItems({ kinds: ['negative_rest_gap'] })).toBe(0)
    expectOpen(await itemById(item.id), 'negative control — the subject contract has no current slip')
    await ownerPool().query(
      `UPDATE review_queue_item SET subject_ref = jsonb_set(subject_ref, '{employment_contract_id}', to_jsonb($2::text)) WHERE id = $1`,
      [item.id, month.contract.id],
    )
    expect(await recheckQueueItems({ kinds: ['negative_rest_gap'] })).toBe(1)
    expectSystemClosed(await itemById(item.id), 'the re-run gap is not negative')

    await supersedeNominalDayHours(6, 5)
    await startRun(period.id)
    const all = await itemsOf('negative_rest_gap', `person_id = $2`, [month.person.id])
    expect(all, 'a recurrence raises a second item').toHaveLength(2)
    expectOpen(all.find((row) => row.id !== item.id)!, 'the recurrence is open')
  })

  it('negative_rest_gap: a re-run that finds the gap while the sweep holds the item waits, and raises afresh once the sweep has closed it', async () => {
    await seedPayrollRuleLayer({ parameters: { rest_proration: { nominal_day_hours: 6 } } })
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    await startRun(period.id)
    const item = await soleItem('negative_rest_gap', `person_id = $2`, [month.person.id])

    const sweep = await ownerPool().connect()
    try {
      await sweep.query('BEGIN')
      await sweep.query(`SELECT id FROM review_queue_item WHERE id = $1 FOR UPDATE`, [item.id])
      let settled = false
      const rerun = startRun(period.id).finally(() => {
        settled = true
      })
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(settled, 'the re-run waits on the item the sweep holds').toBe(false)
      // The sweep measured the gap gone a moment before the re-run found it again.
      await sweep.query(
        `UPDATE review_queue_item SET status = 'resolved', resolution_kind = 'condition_cleared',
                resolution_note = 'زال السبب', resolved_by = 'system', resolved_at = now() WHERE id = $1`,
        [item.id],
      )
      await sweep.query('COMMIT')
      await rerun
    } finally {
      sweep.release()
    }
    const all = await itemsOf('negative_rest_gap', `person_id = $2`, [month.person.id])
    expect(all, 'the gap the re-run measured is raised again').toHaveLength(2)
    expectOpen(all.find((row) => row.id !== item.id)!, 'the recurrence is open')
  })

  it('negative_rest_gap: two contracts\' gaps in one month are two open items — one no longer swallows the other', async () => {
    const legalEntityId = await defaultLegalEntityId()
    const write = (contractId: string) => ({
      kind: 'negative_rest_gap' as const,
      subjectRef: { employment_contract_id: contractId, period: P5_PERIOD_MAY },
      evidence: {},
      legalEntityId,
      period: P5_PERIOD_MAY,
    })
    const noSla = () => ({ dueAfterHours: null, escalatesToRoleId: null, blocksClose: true, queueSlaRuleId: null })
    const raised = await inTransaction((tx) =>
      raiseQueueItems(tx, [write('RESTGAP-CONTRACT-A'), write('RESTGAP-CONTRACT-B')], noSla),
    )
    expect(raised).toBe(2)
    const { rows } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM review_queue_item WHERE kind = 'negative_rest_gap' AND status = 'open'`,
    )
    expect(rows[0]!.n).toBe(2)
  })

  it('advance_recovery: stays open while the recovery runs; closes once it is written off', async () => {
    const person = await seedPersonFixture({ n: 8601, nameAr: 'عامل الاسترداد' })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '300.0000',
      approvedAmount: '300.0000',
      status: 'disbursed',
      voucherNo: 'RECHECK-REC-1',
      channel: 'cash',
    })
    const opened = await createAdvanceRecoveryService().open(advanceId, { last_known_contact: null, note: null }, CTX)
    const item = await soleItem('advance_recovery', `person_id = $2`, [person.id])

    expect(await recheckQueueItems({ kinds: ['advance_recovery'] })).toBe(0)
    expectOpen(await itemById(item.id), 'negative control — the recovery is still open')

    const reasonCodeId = await seedReasonCode({ domain: 'advance', code: 'RECHECKWO' })
    const approver = await seedUser({ id: 'RECHECK-APPROVER', login: 'recheck-approver' })
    await createAdvanceRecoveryService().writeOff(
      opened.recovery.id,
      { reason_code_id: reasonCodeId, second_approver_id: approver.id, note: 'شطب' },
      CTX,
    )
    expect(await recheckQueueItems({ kinds: ['advance_recovery'] })).toBe(1)
    expectSystemClosed(await itemById(item.id), 'the recovery concluded')
  })

  it('advance_reconciliation_gap: closes when the same reconciliation reads a zero gap', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: month.person.id,
      requestedAmount: '1000.0000',
      approvedAmount: '1000.0000',
      status: 'disbursed',
      voucherNo: 'RECHECK-GAP-1',
      channel: 'bank',
      installments: [{ sequence: 1, duePeriod: P5_PERIOD_MAY, amount: '1000.0000' }],
    })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '1200.0000',
      net: '-600.0000',
      lines: [{ lineType: 'advance_repayment', quantity: '1.00', exactAmount: '1200.0000' }],
    })
    const first = await createAdvanceReconciliationService().reconcile(await readerContext(), P5_PERIOD_MAY, { raiseQueueItems: true })
    expect(first.gap).toBe('200.0000')
    const item = await soleItem('advance_reconciliation_gap')

    expect(await recheckQueueItems({ kinds: ['advance_reconciliation_gap'] })).toBe(0)
    expectOpen(await itemById(item.id), 'negative control — 1,200 withheld against 1,000 vouchered')

    // The voucher was for 1,200 all along.
    await ownerPool().query(`UPDATE advance SET approved_amount = 1200, requested_amount = 1200 WHERE id = $1`, [advanceId])
    expect(await recheckQueueItems({ kinds: ['advance_reconciliation_gap'] })).toBe(1)
    const closed = await itemById(item.id)
    expectSystemClosed(closed, 'the gap is zero')
    expect(closed.resolution_note).toContain('1200.0000')
  })

  it('cross_statement_duplicate: closes when the record is no longer on two payable lines', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const record = await seedAttendanceRecordFixture({
      employmentContractId: month.contract.id,
      departmentId: month.department.id,
      entryDate: '2026-05-12',
      payableSeconds: 8 * 3600,
    })
    const runA = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1 })
    const runB = await seedPayrollRunFixture({ versionKind: 'audit', accountingPeriodId: period.id, sequence: 1 })
    const line = (sequence: number) => ({
      lineType: 'basic',
      hourClass: 'basic',
      quantitySeconds: 8 * 3600,
      exactAmount: '20.0000',
      attendanceRecordId: record.id,
      sequence,
    })

    // 0504's preventive rail makes this shape unstorable; lift it for this case only.
    await ownerPool().query(`DROP INDEX payslip_line_one_payable_per_record`)
    try {
      const slipA = await seedPayslipFixture({
        payrollRunId: runA.id, personId: month.person.id, contractId: month.contract.id, periodRef: P5_PERIOD_MAY,
        gross: '20.0000', deductions: '0.0000', net: '20.0000', lines: [line(1)],
      })
      await seedPayslipFixture({
        payrollRunId: runB.id, personId: month.person.id, contractId: month.contract.id, periodRef: P5_PERIOD_MAY,
        gross: '20.0000', deductions: '0.0000', net: '20.0000', lines: [line(1)],
      })
      const detected = await createDuplicateDetector().detect({ periodRef: P5_PERIOD_MAY }, CTX)
      expect(detected.queueItemIds).toHaveLength(1)
      const item = await soleItem('cross_statement_duplicate')

      expect(await recheckQueueItems({ kinds: ['cross_statement_duplicate'] })).toBe(0)
      expectOpen(await itemById(item.id), 'negative control — the record is still paid twice')

      const correction = await ownerPool().connect()
      try {
        await correction.query('BEGIN')
        await correction.query(`SELECT set_config('tajwal.payable_recompute', 'on', true)`)
        await correction.query('UPDATE attendance_record SET payable_seconds = payable_seconds - 3600 WHERE id = $1', [record.id])
        await correction.query('COMMIT')
      } finally { correction.release() }
      expect(await recheckQueueItems({ kinds: ['cross_statement_duplicate'] })).toBe(0)
      expect((await ownerPool().query('SELECT evidence FROM review_queue_item WHERE id = $1', [item.id])).rows[0].evidence.payable_seconds).toBe(7 * 3600)

      await ownerPool().query(`UPDATE payslip_line SET payable = false WHERE id = $1`, [slipA.lineIds[0]])
      expect(await recheckQueueItems({ kinds: ['cross_statement_duplicate'] })).toBe(1)
      expectSystemClosed(await itemById(item.id), 'one payable line left')
    } finally {
      await ownerPool().query(`DELETE FROM payslip_line WHERE attendance_record_id = $1`, [record.id])
      await ownerPool().query(
        `CREATE UNIQUE INDEX IF NOT EXISTS payslip_line_one_payable_per_record ON payslip_line (attendance_record_id)
          WHERE attendance_record_id IS NOT NULL AND payable = true`,
      )
    }
  })

  it('cycle_window_breach: closes when the window covers the record; a record still outside stays open', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      classify: false,
      workedDays: [],
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 12,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const near = await seedAttendanceRecordFixture({
      employmentContractId: month.contract.id,
      departmentId: month.department.id,
      entryDate: '2026-05-20',
      payableSeconds: 8 * 3600,
    })
    const far = await seedAttendanceRecordFixture({
      employmentContractId: month.contract.id,
      departmentId: month.department.id,
      entryDate: '2026-05-28',
      payableSeconds: 8 * 3600,
    })
    await createCycleWindowBreachDetector().detect({ payCycleId: cycle.id }, CTX)
    const nearItem = await soleItem('cycle_window_breach', `subject_ref->>'attendance_record_id' = $2`, [near.id])
    const farItem = await soleItem('cycle_window_breach', `subject_ref->>'attendance_record_id' = $2`, [far.id])

    expect(await recheckQueueItems({ kinds: ['cycle_window_breach'] })).toBe(0)

    // The planned end moves to the 21st: the 20th is now inside, the 28th still outside.
    await ownerPool().query(`UPDATE pay_cycle SET period_end = '2026-05-21' WHERE id = $1`, [cycle.id])
    expect(await recheckQueueItems({ kinds: ['cycle_window_breach'] })).toBe(1)
    expectSystemClosed(await itemById(nearItem.id), 'the 20th is inside the widened window')
    expectOpen(await itemById(farItem.id), 'negative control — the 28th is still outside')
  })
})

const PAYROLL_KINDS: readonly string[] = [
  'negative_net',
  'tax_brackets_missing',
  'negative_rest_gap',
  'advance_recovery',
  'advance_reconciliation_gap',
  'cross_statement_duplicate',
  'cycle_window_breach',
]
