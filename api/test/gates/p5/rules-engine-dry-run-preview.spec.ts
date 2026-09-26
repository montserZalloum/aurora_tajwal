import { RULE_KINDS, type RuleKind } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createContractCohortSource } from '../../../src/kernel/identity/index.js'
import {
  createActivationService,
  createDryRunner,
  createMonthlyEvaluator,
  createRuleSetService,
  type DryRunKindOutcome,
} from '../../../src/kernel/rules/index.js'
import { today } from '../../../src/platform/time.js'
import { fixtureId, seedDraftRuleSet, seedUser, type RuleSpec } from '../../fixtures/p0/index.js'
import { seedAccountingPeriodFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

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

describe('RE-008 / PD-568 · the dry run really previews every kind, for real', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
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

  it('lateness_policy: measurement-only, never money — a real matched-subject count and the resolved-parameter diff', async () => {
    const period = today().slice(0, 7)
    await seedPayrollRuleLayer({ effectiveFrom: '2026-01-01' })
    await seedPayrollMonthFixture({
      period,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      classify: false,
    })

    const draft = await seedOverrideDraft('RF568LATE', 2, {
      lateness_policy: { enabled: true, count_mode: 'beyond_grace' },
    })

    const report = await createDryRunner({
      evaluator: createMonthlyEvaluator(),
      cohorts: createContractCohortSource(),
    }).run(draft.id, period, fixtureId('RF568DRYBY', 4))

    const latenessOutcome = outcomeOf(report, 'lateness_policy')
    expect(latenessOutcome.status).toBe('computed')
    expect(latenessOutcome.changed).toBe(true)
    const outcome = latenessOutcome.outcome as {
      matched_subjects: number
      before_rule_parameters: { count_mode: string } | null
      after_rule_parameters: { count_mode: string } | null
    }
    expect(outcome.matched_subjects).toBeGreaterThanOrEqual(1)
    expect(outcome.before_rule_parameters?.count_mode).toBe('from_shift_start')
    expect(outcome.after_rule_parameters?.count_mode).toBe('beyond_grace')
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
})
