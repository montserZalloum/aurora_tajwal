import { Money, RULE_KINDS, SCOPE_LEVELS, type RuleKind } from '@tajwal/contracts'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createContractCohortSource } from '../../../src/kernel/identity/index.js'
import {
  createActivationService,
  createDryRunner,
  createMonthlyEvaluator,
  createRuleSetService,
  dayFactsPreviewRegistry,
  type DryRunKindOutcome,
} from '../../../src/kernel/rules/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { today } from '../../../src/platform/time.js'
import { fixtureId, seedDraftRuleSet, seedUser, target, type RuleSpec } from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import {
  payslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

afterEach(() => vi.useRealTimers())

/**
 * RE-008 / PD-568 (26 Sep 2026, owner decision 2) — the real dry-run preview.
 *
 * Falsifiers, per the brief: `rest_day_multiplier` with a mid-period effective date
 * (only dates on/after `effective_from` are affected — RE-010's own semantics, PD-562),
 * `rounding` (payable change), `ot_authorization` (classification change), `queue_sla`
 * (queue items), plus a no-leak spec, a period-before-effective-date spec, and an
 * activation-still-gated spec.
 *
 * `createTestApp()` (not a bare service call) is required here: `ruleSetActivationHooks`
 * needs the classification module's real consumer registered (P4-FIX-12b) and
 * `payrollPreviewRegistry` needs `PayrollRunModule`'s boot registration (PD-568) — both
 * only exist once `AppModule` is actually constructed.
 */

const HOUR = 3600

function buildOverrideRules(
  base: Array<{
    kind: RuleKind
    targeting: RuleSpec['targeting']
    priority: number
    scope_level: RuleSpec['scopeLevel']
    template_id: string
    parameters: Record<string, unknown>
  }>,
  overrides: Partial<Record<RuleKind, Record<string, unknown>>>,
  idPrefix: string,
): RuleSpec[] {
  // PD-384: several kinds (pay_model, ...) carry more than one rule in the layer
  // (a generic floor plus attendance-type cohorts) — the floor is the lowest-priority
  // row per kind, which is the one `seedPayrollRuleLayer`'s own override logic patches.
  const byKind = new Map<RuleKind, (typeof base)[number]>()
  for (const row of base) {
    const held = byKind.get(row.kind)
    if (!held || row.priority < held.priority) byKind.set(row.kind, row)
  }
  const carried = base.filter((row) => byKind.get(row.kind) !== row)
  const rules: RuleSpec[] = RULE_KINDS.map((kind, index) => {
    const incumbent = byKind.get(kind)
    if (!incumbent) throw new Error(`buildOverrideRules: no ${kind} rule in the base layer`)
    return {
      id: fixtureId(`${idPrefix}${kind.replaceAll('_', '').slice(0, 6)}`, index + 1),
      kind,
      targeting: incumbent.targeting,
      priority: incumbent.priority,
      scopeLevel: incumbent.scope_level,
      templateId: incumbent.template_id,
      parameters: { ...incumbent.parameters, ...overrides[kind] },
    }
  })
  for (const [index, row] of carried.entries()) {
    rules.push({
      id: fixtureId(`${idPrefix}C${row.kind.replaceAll('_', '').slice(0, 4)}`, index + 1),
      kind: row.kind,
      targeting: row.targeting,
      priority: row.priority,
      scopeLevel: row.scope_level,
      templateId: row.template_id,
      parameters: row.parameters,
    })
  }
  return rules
}

async function activeSystemSetRules(): Promise<{
  id: string
  version: number
  rows: Array<{
    kind: RuleKind
    targeting: RuleSpec['targeting']
    priority: number
    scope_level: RuleSpec['scopeLevel']
    template_id: string
    parameters: Record<string, unknown>
  }>
}> {
  const { rows: setRows } = await ownerPool().query<{ id: string; version: number }>(
    `SELECT id, version FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const set = setRows[0]
  if (!set) throw new Error('activeSystemSetRules: no active system rule set')
  const { rows } = await ownerPool().query(
    `SELECT kind, targeting, priority, scope_level, template_id, parameters
       FROM rule WHERE rule_set_id = $1`,
    [set.id],
  )
  return { id: set.id, version: set.version, rows }
}

/** A draft forked from the CURRENT active set, with the named kinds' generic rule patched. */
async function seedOverrideDraft(
  idPrefix: string,
  version: number,
  overrides: Partial<Record<RuleKind, Record<string, unknown>>>,
): Promise<{ id: string; activeId: string }> {
  const active = await activeSystemSetRules()
  const rules = buildOverrideRules(active.rows, overrides, idPrefix)
  const draft = await seedDraftRuleSet({
    id: fixtureId(`SET${idPrefix}`, version),
    name: `${idPrefix} draft`,
    version,
    forkedFromId: active.id,
    createdBy: fixtureId(`${idPrefix}AUTHOR`, 1),
    rules,
  })
  return { id: draft.id, activeId: active.id }
}

function outcomeOf(report: { kindOutcomes?: DryRunKindOutcome[] }, kind: RuleKind): DryRunKindOutcome {
  const found = report.kindOutcomes?.find((o) => o.kind === kind)
  if (!found) throw new Error(`no kind_outcomes entry for ${kind} — RE-008 forbids a silent absence`)
  return found
}

/** A private sentinel to force `withTransaction` to roll back, the same technique
 *  `kind-preview.ts`'s own `PreviewRollback` uses. */
class RollbackForTest extends Error {}

describe('RE-008 / PD-568 · the dry run really previews every kind, for real', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('skips proposed department-month records in reprocessing and reports them separately', async () => {
    const period = today().slice(0, 7)
    const todayStr = today()
    const [year, monthNumber] = period.split('-').map(Number) as [number, number]
    const calendarDays = new Date(year, monthNumber, 0).getDate()
    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const month = await seedPayrollMonthFixture({
      period,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: String(calendarDays * 80) + '.0000',
      hoursPerDay: 8,
      restDates: [],
      secondsByDay: { [Number(todayStr.slice(8, 10))]: 8 * HOUR },
      classify: true,
    })
    await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: period,
      status: 'proposed',
    })
    const draft = await seedOverrideDraft('RF568PROP', 2, {
      rest_day_multiplier: { enabled: true, multiplier: '1.7500' },
    })
    const dryRunner = await seedUser({ id: fixtureId('RF568PROPBY', 1), login: 'rf568-proposed-runner' })
    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, dryRunner.id)

    expect(report.summary?.reprocessing).toMatchObject({
      recordsRepaid: 0,
      openPeriodsAffected: 0,
      proposedPeriodsSkipped: 1,
    })
  })

  it('rest_day_multiplier: only the date on/after effective_from is priced at the NEW rate (RE-010 mid-period semantics)', async () => {
    const period = today().slice(0, 7)
    const todayStr = today()
    const todayDay = Number(todayStr.slice(8, 10))
    const [y, m] = period.split('-').map(Number) as [number, number]
    const calendarDays = new Date(y, m, 0).getDate()

    // The active layer: rest_day_multiplier defaults to 1.5000 (rest_day_multiplier.ts's
    // own template default) — asserted, not assumed, so this falsifier's "before" number
    // is grounded in a real read, not a guess.
    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const { rows: activeRestRows } = await ownerPool().query<{ parameters: { multiplier: string } }>(
      `SELECT r.parameters FROM rule r JOIN rule_set s ON s.id = r.rule_set_id
        WHERE s.status = 'active' AND r.kind = 'rest_day_multiplier' ORDER BY r.priority ASC LIMIT 1`,
    )
    expect(activeRestRows[0]?.parameters.multiplier).toBe('1.5000')

    const SALARY = String(calendarDays * 80) + '.0000' // basic_hourly = SALARY / (8 * calendarDays) = 10.0000 exactly
    const month = await seedPayrollMonthFixture({
      period,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: SALARY,
      hoursPerDay: 8,
      restDates: [todayStr],
      secondsByDay: { [todayDay]: 8 * HOUR },
      classify: true, // classifies under the (old) active set — the honest "before"
    })

    const openPeriod = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: period,
    })
    expect(openPeriod.id).toBeTruthy()

    // Working a declared rest day is `out_of_roster` (§5.3.8(1)) — withheld (payable_seconds
    // forced to 0 on any REAL recompute) until a supervisor accepts it. The fixture's own
    // direct INSERT bypasses this gate, so the record's FIRST classification (above) already
    // shows the full 8h — but `repayOpenRecords` (PD-563) calls the REAL `payable()` inside
    // the dry run's own reprocessing, which enforces the gate for real. Accept it explicitly,
    // exactly as a supervisor would, so this falsifier prices a REAL accepted rest-day shift,
    // not an artifact of the fixture's shortcut.
    const acceptor = await seedUser({ id: fixtureId('RF568ACCEPT', 1), login: 'rf568-rest-acceptor' })
    await ownerPool().query(
      `UPDATE attendance_record SET out_of_roster_accepted_by = $2, out_of_roster_accepted_at = now()
        WHERE employment_contract_id = $1 AND entry_date = $3::date`,
      [month.contract.id, acceptor.id, todayStr],
    )

    const NEW_MULTIPLIER = '1.7500'
    const draft = await seedOverrideDraft('RF568REST', 2, {
      rest_day_multiplier: { enabled: true, multiplier: NEW_MULTIPLIER },
    })

    const dryRunner = await seedUser({ id: fixtureId('RF568DRYBY', 1), login: 'rf568-rest-runner' })
    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, dryRunner.id)

    // First-principles expectation (hand-computed, NOT read off the evaluator):
    //   basic_hourly = SALARY ÷ (8 × calendarDays) = 10.0000
    //   BEFORE: the whole rest day (8h) still resolves the OLD 1.5000 rate = 120.0000
    //   AFTER:  the SAME day is >= effective_from(today), so activation's own
    //           reclassification restamps it to the draft's rule_set_id, and payroll
    //           prices it at the NEW rate = 8 × 10.0000 × 1.7500 = 140.0000
    //   delta = 140.0000 − 120.0000 = 20.0000 = 8 × 10.0000 × (1.7500 − 1.5000)
    const EXPECTED_GROSS_DELTA = '20.0000'

    const restOutcome = outcomeOf(report, 'rest_day_multiplier')
    expect(restOutcome.status).toBe('computed')
    expect(restOutcome.changed).toBe(true)
    const outcome = restOutcome.outcome as { total_delta: string; evaluated_contracts: number }
    expect(outcome.total_delta, 'RE-008: a real payroll delta, hand-computed independently').toBe(EXPECTED_GROSS_DELTA)
    expect(outcome.evaluated_contracts).toBeGreaterThanOrEqual(1)

    // RE-008/PD-568's own found-empirically case: a bigger rest premium raises the TAXABLE
    // base, so `income_tax`'s own line moves even though NO income_tax rule changed —
    // `income_tax` must show `changed: true` on its OWN, never silently absorbed into
    // `rest_day_multiplier`'s number, and the headline net must be internally consistent
    // with the sum of what every kind reports (a real cross-check, not a hardcoded net).
    const taxOutcome = outcomeOf(report, 'income_tax')
    expect(taxOutcome.status).toBe('computed')
    expect(taxOutcome.changed, 'a cascading effect on an UNCHANGED rule must still show').toBe(true)
    const taxDelta = (taxOutcome.outcome as { total_delta: string }).total_delta
    expect(Number(taxDelta)).toBeGreaterThan(0) // a bigger premium raises tax withheld

    const expectedNet = (Number(EXPECTED_GROSS_DELTA) - Number(taxDelta)).toFixed(4)
    expect(
      report.summary?.net_payroll_delta,
      'the headline is the sum of every kind’s own reported delta — never a smaller, silent number',
    ).toBe(expectedNet)
    expect(report.summary?.net_payroll_delta).not.toBe('0.0000')
    expect(report.summary?.period_before_effective).toBe(false)
  })

  it('R2-001: a premium split across TWO rule-set windows sums, never overwrites — dry run == hand-computed == real activation + payroll run', async () => {
    // rules-engine QA run 02, 27 Sep 2026 (orchestrator-confirmed in code): building the
    // per-key line map with `new Map(lines.map(line => [key, ...]))` let the SECOND
    // window's line silently OVERWRITE the first under the same (line_type, hour_class)
    // key — a mid-period rest_day_multiplier change reported total_delta -298.0928 when
    // the real activation's own effect was +49.68. This falsifier reproduces the SHAPE
    // (two rest days in one contract-period, one before `effective_from`, one on/after
    // it, so AFTER prices TWO windows for the SAME `rest_day_work|rest_day` key while
    // BEFORE prices only one) and proves three independently-computed numbers agree.
    // The two-window case needs one day before today's effective date. If the suite
    // happens to run on day 1, pin the business clock to day 2 so the same falsifier
    // remains meaningful instead of failing because the calendar has no earlier day.
    const wallToday = today()
    if (wallToday.slice(8, 10) === '01') {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(`${wallToday.slice(0, 7)}-02T12:00:00.000Z`))
    }
    const period = today().slice(0, 7)
    const todayStr = today()
    const todayDay = Number(todayStr.slice(8, 10))
    expect(todayDay, 'this falsifier needs a day earlier in the month than today').toBeGreaterThan(1)
    const day1Str = `${period}-01`
    const [y, m] = period.split('-').map(Number) as [number, number]
    const calendarDays = new Date(y, m, 0).getDate()

    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const { rows: activeRestRows } = await ownerPool().query<{ parameters: { multiplier: string } }>(
      `SELECT r.parameters FROM rule r JOIN rule_set s ON s.id = r.rule_set_id
        WHERE s.status = 'active' AND r.kind = 'rest_day_multiplier' ORDER BY r.priority ASC LIMIT 1`,
    )
    expect(activeRestRows[0]?.parameters.multiplier).toBe('1.5000')

    const SALARY = String(calendarDays * 80) + '.0000' // basic_hourly = SALARY / (8 × calendarDays) = 10.0000 exactly
    const month = await seedPayrollMonthFixture({
      period,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: SALARY,
      hoursPerDay: 8,
      // Every OTHER day of the month is an ORDINARY work day, auto-populated with its
      // own 8h record (`seedPayrollMonthFixture`'s own default `workedDays`) — a real
      // payroll `start()` needs full classification coverage, so nothing here is left
      // as a gap. Only the two test dates are overridden to `rest`.
      restDates: [day1Str, todayStr],
      secondsByDay: { 1: 8 * HOUR, [todayDay]: 8 * HOUR },
      classify: true,
    })
    const openPeriod = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: period })

    // Both worked rest days are `out_of_roster` until accepted (§5.3.8(1)) — accept
    // BOTH, exactly as the single-day falsifier above does, so neither's real payable
    // recompute (activation's own `repayOpenRecords`) withholds it.
    const acceptor = await seedUser({ id: fixtureId('RF568R2ACCEPT', 1), login: 'r2001-rest-acceptor' })
    await ownerPool().query(
      `UPDATE attendance_record SET out_of_roster_accepted_by = $2, out_of_roster_accepted_at = now()
        WHERE employment_contract_id = $1 AND entry_date IN ($3::date, $4::date)`,
      [month.contract.id, acceptor.id, day1Str, todayStr],
    )

    // -------------------------------------------------------------- (1) REAL, BEFORE any change
    const payrollActor = await seedUser({ id: fixtureId('RF568R2PAY', 1), login: 'r2001-payroll-actor' })
    const CTX = { actorId: payrollActor.id, actorRole: 'system', realm: 'staff' as const, requestId: fixtureId('RF568R2REQ', 1) }
    const runBefore = await createPayrollRunService().start(
      { accounting_period_id: openPeriod.id, version_kind: 'audit' },
      CTX,
    )
    const { rows: slipBeforeRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [runBefore.run_id, month.contract.id],
    )
    const slipBeforeId = slipBeforeRows[0]?.id
    if (!slipBeforeId) throw new Error('R2-001 falsifier: the BEFORE run produced no payslip')
    const linesBefore = await payslipLines(slipBeforeId)
    const restLinesBefore = linesBefore.filter((l) => l['line_type'] === 'rest_day_work')
    const realBefore = restLinesBefore.reduce((sum, l) => sum.add(Money.of(String(l['amount']))), Money.zero())
    // ONE window (nothing reclassified yet) — one line, the whole 16h at the OLD rate.
    expect(restLinesBefore, 'BEFORE: no window split yet').toHaveLength(1)
    expect(realBefore.toString()).toBe('240.0000') // 16h × 10.0000 × 1.5000

    // -------------------------------------------------------------- (2) the dry run
    const NEW_MULTIPLIER = '1.7500'
    const draft = await seedOverrideDraft('RF568R2WIN', 2, {
      rest_day_multiplier: { enabled: true, multiplier: NEW_MULTIPLIER },
    })
    const dryRunner = await seedUser({ id: fixtureId('RF568R2DRY', 1), login: 'r2001-dry-runner' })
    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, dryRunner.id)

    // First-principles hand computation (NOT read off the evaluator):
    //   day1 (< effective_from): stays at the OLD rate on BOTH sides of the dry run —
    //     8h × 10.0000 × 1.5000 = 120.0000, contributing ZERO to the delta.
    //   today (>= effective_from): OLD rate before (120.0000), NEW rate after
    //     (8h × 10.0000 × 1.7500 = 140.0000) — contributes +20.0000.
    //   total delta = 0 + 20.0000 = 20.0000.
    const HAND_COMPUTED_DELTA = '20.0000'
    const restOutcome = outcomeOf(report, 'rest_day_multiplier')
    expect(restOutcome.status).toBe('computed')
    const dryOutcome = restOutcome.outcome as { total_delta: string }
    expect(
      dryOutcome.total_delta,
      'R2-001: summed over both windows, never one window overwriting the other',
    ).toBe(HAND_COMPUTED_DELTA)

    // -------------------------------------------------------------- (3) REAL activation + payroll run
    const activator = await seedUser({ id: fixtureId('RF568R2ACT', 1), login: 'r2001-activator' })
    await ownerPool().query(
      `INSERT INTO completeness_report (id, rule_set_id, version_hash, ran_by, cohort_count, error_count, warning_count, rows)
       VALUES ($1, $2, $3, $4, 1, 0, 0, '[]'::jsonb)`,
      [fixtureId('RF568R2CMPL', 1), draft.id, 'hash-v2', activator.id],
    )
    await ownerPool().query('UPDATE rule_set SET completeness_report_id = $2 WHERE id = $1', [
      draft.id,
      fixtureId('RF568R2CMPL', 1),
    ])
    const activated = await createActivationService().activate(draft.id, activator.id, 'R2-001 falsifier')
    expect(activated.status).toBe('active')

    const runAfter = await createPayrollRunService().start(
      { accounting_period_id: openPeriod.id, version_kind: 'audit' },
      CTX,
    )
    const { rows: slipAfterRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [runAfter.run_id, month.contract.id],
    )
    const slipAfterId = slipAfterRows[0]?.id
    if (!slipAfterId) throw new Error('R2-001 falsifier: the AFTER run produced no payslip')
    const linesAfter = await payslipLines(slipAfterId)
    const restLinesAfter = linesAfter.filter((l) => l['line_type'] === 'rest_day_work')
    // TWO windows now — day1's own line (unchanged, OLD rate) and today's (NEW rate) —
    // the exact shape `evaluator.ts`'s `priceMultiWindowPremiums` produces per PD-562.
    expect(restLinesAfter, 'AFTER: a real two-window split').toHaveLength(2)
    const realAfter = restLinesAfter.reduce((sum, l) => sum.add(Money.of(String(l['amount']))), Money.zero())
    const realDelta = realAfter.sub(realBefore)

    expect(realAfter.toString(), 'real activation + payroll run: 120.0000 (day1, unchanged) + 140.0000 (today, new rate)').toBe(
      '260.0000',
    )
    expect(realDelta.toString(), 'the real activation + payroll run’s own delta').toBe(HAND_COMPUTED_DELTA)
    expect(
      dryOutcome.total_delta,
      'the dry run, the hand computation and the real activation + payroll run all agree',
    ).toBe(realDelta.toString())
  })

  it('rounding: a real payable-seconds change, reported as a real count, never a zero', async () => {
    const period = today().slice(0, 7)
    const todayStr = today()

    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const month = await seedPayrollMonthFixture({
      period,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      secondsByDay: { [Number(todayStr.slice(8, 10))]: 8 * HOUR + 300 }, // 8h05 — rounds differently per granularity
      classify: true,
    })
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: period })

    const draft = await seedOverrideDraft('RF568ROUND', 2, {
      rounding: { enabled: true, granularity: 'nearest_half', applied_at: 'per_day' },
    })

    const dryRunner = await seedUser({ id: fixtureId('RF568DRYBY', 2), login: 'rf568-round-runner' })
    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, dryRunner.id)

    const roundingOutcome = outcomeOf(report, 'rounding')
    expect(roundingOutcome.status).toBe('computed')
    expect(roundingOutcome.changed).toBe(true)
    const outcome = roundingOutcome.outcome as { changed_records: number }
    expect(outcome.changed_records, 'a real changed-payable-seconds count, not a zero').toBeGreaterThanOrEqual(1)
  })

  it('queue_sla: real open queue items governed by a changed rule are named, with their due date', async () => {
    const period = today().slice(0, 7)
    const layer = await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const activeQueueSlaRuleId = layer.ruleIds.queue_sla

    const itemId = fixtureId('RF568QI', 1)
    await ownerPool().query(
      `INSERT INTO review_queue_item
         (id, legal_entity_id, kind, subject_ref, status, due_at, queue_sla_rule_id, detected_at)
       VALUES ($1, default_legal_entity_id(), 'unauthorised_overtime', '{}'::jsonb, 'open',
               now() + interval '2 days', $2, now())`,
      [itemId, activeQueueSlaRuleId],
    )

    const draft = await seedOverrideDraft('RF568QSLA', 2, {
      queue_sla: { enabled: true, due_after_hours: 24, escalates_to_role: 'department_head', blocks_close: true },
    })

    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, fixtureId('RF568DRYBY', 3))

    const queueOutcome = outcomeOf(report, 'queue_sla')
    expect(queueOutcome.status).toBe('computed')
    expect(queueOutcome.changed).toBe(true)
    const outcome = queueOutcome.outcome as { open_queue_items_affected: number; sample: Array<{ id: string }> }
    expect(outcome.open_queue_items_affected).toBeGreaterThanOrEqual(1)
    expect(outcome.sample.some((row) => row.id === itemId)).toBe(true)
  })

  it('lateness_policy: a real grace cascade reports WHY it shows 0 days, never a bare 0 (27 Sep 2026 follow-up)', async () => {
    const period = today().slice(0, 7)
    const todayStr = today()

    // grace_policy stays at its template default (lateness_grace_minutes: 15) on the
    // active set — asserted below, not assumed. lateness_policy.count_mode stays at its
    // default ('from_shift_start') on BOTH sets: this falsifier's whole point is that
    // lateness_policy's own outcome moves WITHOUT lateness_policy's own rule changing —
    // grace_policy is the only rule this draft touches.
    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const { rows: activeGraceRows } = await ownerPool().query<{ parameters: { lateness_grace_minutes: number } }>(
      `SELECT r.parameters FROM rule r JOIN rule_set s ON s.id = r.rule_set_id
        WHERE s.status = 'active' AND r.kind = 'grace_policy' ORDER BY r.priority ASC LIMIT 1`,
    )
    expect(activeGraceRows[0]?.parameters.lateness_grace_minutes).toBe(15)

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
      effectiveFrom: '2025-01-01',
    })
    // officeId's shift (seedShiftTypesFixture): window_start 07:00 Asia/Amman, 8h. No
    // rest weekdays at all (SeedRosterCoverOptions' own default), so "today" is a WORK
    // day whatever weekday it happens to be when this spec runs.
    await seedRosterCoverFixture({ contractIds: [contract.id], period, hours: 8 })

    // Arrival 07:20 Amman — 20 minutes (1200 s) after the 07:00 shift start.
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: todayStr,
      deviceSeconds: 8 * HOUR,
      payableSeconds: 8 * HOUR,
      segments: [{ inAt: `${todayStr}T07:20:00+03:00`, outAt: `${todayStr}T15:20:00+03:00`, origin: 'supervisor_typed' }],
    })

    const draft = await seedOverrideDraft('RF568LATE', 2, {
      // A real change (15 → 30 minutes) — but see the finding below.
      grace_policy: { enabled: true, lateness_grace_minutes: 30 },
    })

    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, fixtureId('RF568DRYBY', 4))

    // grace_policy itself is a CLASSIFICATION_KIND (payable-layer, PAYABLE_KINDS) — its
    // OWN outcome is the attendance_record.payable_seconds diff (unaffected here: lateness
    // is measurement-only and never moves payable seconds, PD-545) — asserted separately
    // from lateness_policy's cascaded outcome below, never conflated.
    const graceOutcome = outcomeOf(report, 'grace_policy')
    expect(graceOutcome.status).toBe('computed')

    // FINDING (27 Sep 2026 follow-up, recorded in PD-569): `day-facts.ts`'s own `statusOf`
    // marks EVERY date on/after `today()` as `upcoming`, UNCONDITIONALLY — a day that has
    // not ended cannot be judged present/absent/late, whatever punches it already
    // carries. A real activation ALSO always stamps `effective_from = today()` (PD-351),
    // so the FIRST date the new grace value could ever govern (today) is exactly the date
    // this file refuses to judge. This is not a gap in the seam fix (day-facts.ts DOES
    // read through the ambient transaction now — see the direct seam falsifier below,
    // which proves it) — it is a genuine, discovered property of "preview activating
    // right now": the change is real, and `not_yet_observable` says so explicitly, rather
    // than a bare, misleading 0.
    const latenessOutcome = outcomeOf(report, 'lateness_policy')
    expect(latenessOutcome.status).toBe('computed')
    const outcome = latenessOutcome.outcome as {
      changed_days: number
      rule_changed: boolean
      not_yet_observable: boolean
      note: string
    }
    expect(outcome.rule_changed, 'lateness_policy’s OWN rule never changed in this draft').toBe(false)
    expect(outcome.changed_days).toBe(0)
    expect(
      outcome.not_yet_observable,
      'a real cascading change with zero OBSERVABLE days must say why, not read as "no effect"',
    ).toBe(true)
    expect(outcome.note).toContain('لم ينتهِ بعد')
  })

  it('day-facts seam: attendanceDayFacts reads the AMBIENT transaction, not the last committed state (27 Sep 2026 follow-up)', async () => {
    // A direct, narrow proof of the fix: `loadLeaveDays` (one of the four `appPool()`
    // sites this follow-up moved onto `queryable()`) is exercised with an UNCOMMITTED
    // `leave_request` row. `statusOf` checks `onLeave` BEFORE the `upcoming` check
    // (day-facts.ts's own order), so this reaches a real status difference on TODAY
    // itself — sidestepping the "today is upcoming" finding above entirely, and giving a
    // clean before/inside/after proof without needing to touch any frozen rule_set row
    // (INV-15 would refuse an UPDATE on the active set's own rules; this test never tries).
    const todayStr = today()
    const period = todayStr.slice(0, 7)

    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture({ n: 3 })
    const contract = await seedContractFixture({
      n: 3,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
      effectiveFrom: '2025-01-01',
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period, hours: 8 })

    const previewer = dayFactsPreviewRegistry.current()
    if (!previewer) throw new Error('dayFactsPreviewRegistry has no consumer registered — createTestApp() should have booted one')
    const legalEntityId = await ownerPool()
      .query<{ legal_entity_id: string }>('SELECT legal_entity_id FROM employment_contract WHERE id = $1', [contract.id])
      .then((r) => r.rows[0]!.legal_entity_id)
    const previewArgs = {
      employmentContractIds: [contract.id],
      from: todayStr,
      to: todayStr,
      asOf: todayStr,
      legalEntityId,
      by: fixtureId('RF568SEAMBY', 1),
      realm: 'staff' as const,
    }

    const { rows: leaveTypeRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM leave_type WHERE legal_entity_id = $1 LIMIT 1`,
      [legalEntityId],
    )
    let leaveTypeId = leaveTypeRows[0]?.id
    if (!leaveTypeId) {
      leaveTypeId = fixtureId('RF568LVTP', 1)
      await ownerPool().query(
        `INSERT INTO leave_type
           (id, legal_entity_id, kind, name_ar, annual_entitlement_days, carries_over, expires_with_contract_year)
         VALUES ($1, $2, 'annual', 'إجازة سنوية', 14, true, false)`,
        [leaveTypeId, legalEntityId],
      )
    }

    // BEFORE, outside any transaction: no leave request exists yet — today is NOT 'leave'
    // (it is 'upcoming', per the finding above, but definitely not 'leave').
    const before = await previewer.preview(previewArgs)
    expect(before[0]?.status).not.toBe('leave')

    // Inside ONE transaction, insert an APPROVED leave request covering today — NEVER
    // COMMITTED. The INSERT runs on `tx` itself (not `ownerPool()`, a separate connection),
    // so it is genuinely uncommitted on the SAME connection `currentTx()` hands back.
    const leaveRequestId = fixtureId('RF568LVRQ', 1)
    await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO leave_request
           (id, person_id, employment_contract_id, leave_type_id, from_date, to_date, days, status,
            approved_by, decided_at)
         VALUES ($1, $2, $3, $4, $5::date, $5::date, 1, 'approved',
                 (SELECT id FROM user_account LIMIT 1), now())`,
        [leaveRequestId, person.id, contract.id, leaveTypeId, todayStr],
      )
      // The SEAM: called from INSIDE this transaction, `currentTx()` is this transaction's
      // own client — `day-facts.ts`'s `queryable()` (specifically `loadLeaveDays`) must
      // read THIS uncommitted INSERT, not the last committed state on a second connection.
      const inside = await previewer.preview(previewArgs)
      expect(
        inside[0]?.status,
        'the seam fix: attendanceDayFacts must see this transaction’s OWN uncommitted leave request',
      ).toBe('leave')
      throw new RollbackForTest()
    }).catch((error) => {
      if (!(error instanceof RollbackForTest)) throw error
    })

    // AFTER the rollback, outside any transaction again: the leave request never
    // committed, so today reads exactly as it did before — no leak.
    const after = await previewer.preview(previewArgs)
    expect(after[0]?.status, 'no leak: the rolled-back leave request must not persist').toBe(before[0]?.status)
  })

  it('period-before-effective-date: never a bare 0 — the report says WHY there is no effect', async () => {
    await seedPayrollRuleLayer({ effectiveFrom: '2020-01-01' })
    const draft = await seedOverrideDraft('RF568PAST', 2, {
      rest_day_multiplier: { enabled: true, multiplier: '9.0000' },
    })
    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, '2020-02', fixtureId('RF568DRYBY', 5))

    expect(report.summary?.period_before_effective).toBe(true)
    expect(String(report.summary?.period_before_effective_message ?? '')).toContain('لا أثر')
  })

  it('daily-wage cohort rows reuse the same contract totals returned by the P-2 preview', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-15T12:00:00.000Z'))
    const period = '2026-05'
    const effectiveDate = '2026-05-01'
    await seedPayrollRuleLayer({ effectiveFrom: '2020-01-01' })
    const month = await seedPayrollMonthFixture({
      period,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '14.0000',
      hoursPerDay: 8,
      restDates: [effectiveDate],
      secondsByDay: { 1: 3 * HOUR, 15: 8 * HOUR },
      classify: true,
    })
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: period })
    const draft = await seedOverrideDraft('RF568DAILY', 2, {
      rest_day_multiplier: {
        enabled: true,
        variant: 'flat_per_hour',
        multiplier: '1.5000',
        flat_hourly: '1.0000',
      },
    })
    const { rows: restDayTemplates } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM rule_template
        WHERE kind = 'rest_day_multiplier' AND code = 'default' AND template_version = 2`,
    )
    const restDayTemplate = restDayTemplates[0]
    if (!restDayTemplate) throw new Error('daily-wage dry-run witness: migration 1283 did not install rest-day v2')
    await ownerPool().query(
      `UPDATE rule SET template_id = $2
        WHERE rule_set_id = $1 AND kind = 'rest_day_multiplier'`,
      [draft.id, restDayTemplate.id],
    )
    const versionHash = await createRuleSetService().versionHash(draft.id)
    await ownerPool().query('UPDATE rule_set SET version_hash = $2 WHERE id = $1', [draft.id, versionHash])
    const dryRunner = await seedUser({ id: fixtureId('RF568DRYBY', 8), login: 'rf568-daily-runner' })
    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, dryRunner.id, { effectiveFrom: effectiveDate })

    expect(report.summary?.period_before_effective).toBe(false)
    expect(report.summary?.effective_from).toBe(effectiveDate)
    const p2Deltas = report.summary?.employee_deltas as Array<{
      employmentContractId: string; before: string; after: string; delta: string
    }>
    const p2 = p2Deltas.find((entry) => entry.employmentContractId === month.contract.id)
    expect(p2, 'the P-2 payroll preview must have priced this daily-wage contract').toBeDefined()
    const row = report.rows.find((entry) =>
      (entry as unknown as { employment_contract_id?: string }).employment_contract_id === month.contract.id,
    )
    expect(row, 'daily_wage must be a priced cohort row, not a skipped subject').toBeDefined()
    expect(row).toMatchObject({ employment_contract_id: month.contract.id, before: p2?.before, after: p2?.after, delta: p2?.delta })
    expect(
      (report.summary?.skipped_subjects as Array<{ subject: { person_id?: string }; reason: string }>).some(
        (entry) => entry.subject.person_id === month.person.id && entry.reason.startsWith('pay_model.daily_wage'),
      ),
    ).toBe(false)
  })

  it('no-leak: the always-rolled-back simulation writes nothing outside its own report row', async () => {
    const period = today().slice(0, 7)
    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const month = await seedPayrollMonthFixture({
      period,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      secondsByDay: { [Number(today().slice(8, 10))]: 8 * HOUR },
      classify: true,
    })
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: period })
    const draft = await seedOverrideDraft('RF568LEAK', 2, {
      rest_day_multiplier: { enabled: true, multiplier: '1.9999' },
      rounding: { enabled: true, granularity: 'nearest_half', applied_at: 'per_day' },
    })
    // Seeded BEFORE the fingerprint: the previewer's own real user is a fixture, not a
    // side effect of running the dry run — the no-leak check must not see it as one.
    const dryRunner = await seedUser({ id: fixtureId('RF568DRYBY', 6), login: 'rf568-leak-runner' })

    async function fingerprint(): Promise<Record<string, string>> {
      const tables = [
        'rule_set',
        'day_classification',
        'attendance_record',
        'payroll_run',
        'payslip',
        'payslip_line',
        'audit_event',
      ]
      const out: Record<string, string> = {}
      for (const table of tables) {
        const { rows } = await ownerPool().query<{ n: number; h: string | null }>(
          `SELECT count(*)::int AS n, md5(coalesce(string_agg(id, ',' ORDER BY id), '')) AS h FROM ${table}`,
        )
        out[table] = `${rows[0]?.n}:${rows[0]?.h}`
      }
      return out
    }

    const before = await fingerprint()
    await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, dryRunner.id)
    const after = await fingerprint()

    for (const table of Object.keys(before)) {
      if (table === 'rule_set') {
        // The dry run itself INSERTS its own report row and writes dry_run_report_id/
        // status back onto rule_set (the legacy write path, unchanged) — the row COUNT
        // for rule_set is allowed to grow (the report row is expected), but no EXISTING
        // rule_set row's status may have moved to 'active'/'superseded' by the preview.
        const { rows } = await ownerPool().query<{ n: number }>(
          `SELECT count(*)::int AS n FROM rule_set WHERE id = ANY($1::text[]) AND status IN ('active', 'superseded')`,
          [[draft.id, draft.activeId]],
        )
        expect(rows[0]?.n, 'the hypothetical activation must never survive the rollback').toBe(1) // only the REAL active row
        continue
      }
      expect(after[table], `${table} must be byte-identical after a dry run (no leak)`).toBe(before[table])
    }
  })

  it('activation is still gated exactly as before: a stale dry-run report (edited rules since) refuses activation', async () => {
    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const draft = await seedOverrideDraft('RF568GATE', 2, {
      rest_day_multiplier: { enabled: true, multiplier: '1.6000' },
    })
    await seedUser({ id: fixtureId('RF568GATEACT', 1), login: 'rf568-gate-activator' })

    // No dry run at all yet — activation must refuse (DryRunRequired), exactly as before
    // this lane's change.
    await expect(
      createActivationService().activate(draft.id, fixtureId('RF568GATEACT', 1), 'RE-008 gate falsifier'),
    ).rejects.toMatchObject({ code: 'DryRunRequired' })

    // Run the (now real) dry run, then edit a rule — the STORED version_hash moves, so
    // the just-run report no longer binds, and activation must still refuse.
    await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, '2026-05', fixtureId('RF568DRYBY', 7))

    await ownerPool().query(
      `UPDATE rule SET parameters = parameters || '{"multiplier": "1.6100"}'::jsonb
        WHERE rule_set_id = $1 AND kind = 'rest_day_multiplier'`,
      [draft.id],
    )
    const newHash = await createRuleSetService().versionHash(draft.id)
    await ownerPool().query('UPDATE rule_set SET version_hash = $2 WHERE id = $1', [draft.id, newHash])

    await expect(
      createActivationService().activate(draft.id, fixtureId('RF568GATEACT', 1), 'RE-008 gate falsifier'),
    ).rejects.toMatchObject({ code: 'DryRunRequired' })
  })

  it('R2-UX-001: a MONEY_KINDS rule that changed but matched none of the evaluated contracts carries a note, not a bare zero', async () => {
    // rules-engine QA run 02 (27 Sep 2026): PD-568's own MONEY_KINDS branch was built
    // to cover exactly this case — `kindChanged: true` (the rule set differs) but
    // `total_delta: "0.0000"` (it priced to nothing) — and shipped with no `note`,
    // unlike every sibling branch the same fix built (the truly-unchanged path, and
    // every classification/policy/queue_sla/billing family).
    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    const period = today().slice(0, 7)
    const month = await seedPayrollMonthFixture({
      period,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '2400.0000',
      hoursPerDay: 8,
      classify: true,
    })
    const openPeriod = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: period,
    })
    expect(openPeriod.id).toBeTruthy()

    // A draft that adds an EXTRA rest_day_multiplier candidate targeted at a person
    // who does not exist — the rule set for this kind genuinely differs (an extra
    // candidate is a fingerprint the active set never had, `changedKindsOf`'s own
    // size/fingerprint comparison), yet it can never win resolution for anyone, so
    // the winning rule — and every priced line — is byte-identical to the active set.
    const active = await activeSystemSetRules()
    const restBase = active.rows.find((row) => row.kind === 'rest_day_multiplier')
    if (!restBase) throw new Error('no rest_day_multiplier rule in the active system set')
    const rules: RuleSpec[] = active.rows.map((row, index) => ({
      id: fixtureId(`RFUX${row.kind.replaceAll('_', '').slice(0, 6)}`, index + 1),
      kind: row.kind,
      targeting: row.targeting,
      priority: row.priority,
      scopeLevel: row.scope_level,
      templateId: row.template_id,
      parameters: row.parameters,
    }))
    rules.push({
      id: fixtureId('RFUXNOMATCH', 1),
      kind: 'rest_day_multiplier',
      targeting: target('person', 'in', ['01PERSON0000NONEXISTENT01']),
      priority: 999,
      scopeLevel: SCOPE_LEVELS.person,
      templateId: restBase.template_id,
      // Wildly different from the base rule's own multiplier — if this candidate ever
      // won for the real contract, the delta below would be large and obvious, not zero.
      parameters: { enabled: true, multiplier: '9.0000' },
    })
    const draft = await seedDraftRuleSet({
      id: fixtureId('SETRFUX', 2),
      name: 'R2-UX-001 draft',
      version: 2,
      forkedFromId: active.id,
      createdBy: fixtureId('RFUXAUTHOR', 1),
      rules,
    })

    const dryRunner = await seedUser({ id: fixtureId('RFUXDRYBY', 1), login: 'r2ux001-dry-runner' })
    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, dryRunner.id)

    const restOutcome = outcomeOf(report, 'rest_day_multiplier')
    expect(restOutcome.status).toBe('computed')
    // The priced total genuinely did not move — the unmatched candidate never won.
    expect(restOutcome.changed).toBe(false)
    const outcome = restOutcome.outcome as {
      total_delta: string
      rule_changed: boolean
      matched_lines: number
      note?: string
    }
    expect(outcome.total_delta).toBe('0.0000')
    // The fact the OLD validator's own root-cause bug hid: the rule set DID change.
    expect(outcome.rule_changed, 'the extra candidate must register as a real change').toBe(true)
    expect(outcome.matched_lines).toBe(0)
    expect(outcome.note, 'R2-UX-001: a changed-but-zero-match outcome must not be a bare 0').toBeTruthy()
    expect(outcome.note?.length ?? 0).toBeGreaterThan(0)
  })
})
