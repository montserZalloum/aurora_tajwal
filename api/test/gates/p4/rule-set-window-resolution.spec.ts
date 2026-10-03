import {
  NoRuleResolves,
  SCOPE_LEVELS,
  type RuleKind,
  type TargetingSubject,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { templateId } from '../../../db/seed/templates.js'
import {
  createActivationService,
  createResolver,
  createRuleSetService,
  type ExplainableResolution,
  type RuleSetRow,
} from '../../../src/kernel/rules/index.js'
import { createPayImpactEvaluator } from '../../../src/operations/rostering/flip/pay-impact.js'
import { today } from '../../../src/platform/time.js'
import {
  activateSeededRuleSet,
  attachCompletenessReport,
  attachDryRunReport,
  fixtureId,
  seedDraftRuleSet,
  seedReasonCode,
  seedTemplates,
  seedUser,
  target,
  type RuleSpec,
} from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { registerPayrollDryRunEvaluator } from '../../../src/money/payroll/index.js'

// PD-362: this spec builds the flip's pay-impact evaluator directly
// (`createPayImpactEvaluator()` → `createMonthlyEvaluator()`), and its pay-impact describe
// runs before the app-booting one — register the payroll evaluator for the process.
beforeAll(() => {
  registerPayrollDryRunEvaluator()
})

/**
 * PD-351 · a system rule set governs every date in its half-open window
 * `[effective_from, effective_to)` whether its status is `active` or `superseded`.
 *
 * ## The defect this file pins (P4-FIX-14, Q-P4-2)
 *
 * Every as-of resolver reads `status = 'active'` NEXT TO the window it already applies:
 * `kernel/rules/resolver.ts`'s `loadCandidates`, `kernel/rules/rule-set.service.ts`'s
 * `activeFor`, the classification runner's `resolveActiveRuleSet`, the classification
 * `live-resolver`'s `loadLiveCandidates` and the flip's `activeSystemRuleSetId` — and
 * `activate()` (`kernel/rules/dry-run/activation.service.ts`) marks the previous system set
 * `superseded` WITHOUT closing its `effective_to`. So the moment v2 goes live on the 16th,
 * every record dated the 1st–15th resolves NO set: `POST /classification/run` for that month
 * answers 500 (`NoActiveRuleSetError`) and an attendance edit on such a record classifies
 * nothing. Reproduced live on 16 Sep 2026 (`docs/handoffs/2026-09-16-p4-t14-gate-rerun.md`,
 * «Q-P4-2 reproduced live»; `docs/phases/STATUS.md` → «Open blockers» → Q-P4-2).
 *
 * ## Sources for every pin
 *
 * - **PD-351** (`docs/phases/DECISIONS.md`): `activate()` closes the predecessor's window at
 *   the successor's `effective_from` in the same UPDATE that marks it `superseded`; every
 *   as-of resolver reads `status IN ('active', 'superseded')` together with the window it
 *   already applied; migration `0406_*` backfills `effective_to` on every superseded system
 *   set and adds an EXCLUDE over `(legal_entity_id, daterange(effective_from, effective_to,
 *   '[)'))` for system sets in `{active, superseded}`. A date before the FIRST activated
 *   set's `effective_from` still resolves nothing — the truthful answer.
 * - **AD-2**: everything is effective-dated and versioned; nothing is edited in place.
 * - **phase-0 spec §1.2** (the `rule_set` comment: `effective_from, effective_to` are the
 *   window; status is the lifecycle) and **§2.5** (`activate()` marks the previously active
 *   set `superseded` with `superseded_by`, all in one transaction).
 * - **phase-4 spec §2.9** (recomputation, triggers, idempotency: the runner resolves a rule
 *   set per record/period; running/complete runs require one, while 1112 permits a NULL set
 *   only on a failed background-request audit row).
 * - **migration `0006_rules.sql`**: the `rule_set` table, `rule_set_one_active_system`, and
 *   the INV-15 trigger `rule_set_is_frozen`.
 * - **16 Sep 2026 handoff** (`docs/handoffs/2026-09-16-p4-t14-gate-rerun.md`).
 *
 * ## Red for the right reason
 *
 * Every case below is RED on the current tree because the FEATURE is absent — the resolver
 * finds no active set and the runner answers 500 (`NoActiveRuleSetError`), `activeFor`
 * throws «no active system rule set», the flip reports `not_computed`, and the EXCLUDE
 * constraint does not exist so the UPDATE succeeds. No case fails on an import, fixture or
 * schema error. The `2026-06-01` / `2026-06-20` / `2025-12-31` cases and the
 * `rule_set_one_active_system` case are positive controls, marked as such where they appear.
 *
 * TEST-ONLY PASS. Nothing under `api/src` or `api/db` is changed; no fixture or other spec
 * is edited.
 */

const HOUR = 3600
const LEGAL_ENTITY = 'TAJWAL'
const REASON = 'PD-351 — a superseded set still governs its own window'

// ---------------------------------------------------------------- case 1 · activate() closes

const AUTHOR = fixtureId('USERPD351AUT', 1)
const ACTIVATOR = fixtureId('USERPD351ACT', 2)

type Draft = { id: string; hash: string }

/**
 * The `RuleSetRow` shape the activate route returns today (`kernel/rules/index.ts:34-55`).
 *
 * PD-563 (26 Sep 2026, RE-011/UX-003) added `reprocessing`, populated ONLY on `activate()`'s
 * own return value (see `gates/p4/rule-activation-whole-population-run.spec.ts`, which pins
 * it) — every other key here, and their values' shape, is exactly what the route returned
 * before PD-563.
 */
type RuleSetRowKey = keyof RuleSetRow
const RULE_SET_ROW_KEYS: readonly RuleSetRowKey[] = [
  'id',
  'legalEntityId',
  'name',
  'kind',
  'status',
  'version',
  'versionHash',
  'effectiveFrom',
  'forkedFromId',
  'supersededBy',
  'createdBy',
  'createdByDisplayName',
  'activatedBy',
  'activatedByDisplayName',
  'dryRunReportId',
  'completenessReportId',
  'reprocessing',
]

/** A draft with one `pay_model` rule and the same hash — the raw activation-path base. */
async function seedDraft(version: number, createdBy: string): Promise<Draft> {
  const templates = await seedTemplates()
  const payModel = templates.get('pay_model')!
  const id = fixtureId('SETPD351DRAFT', version)
  const hash = `hash-pd351-v${version}`
  await seedDraftRuleSet({
    id,
    name: `pd351 v${version}`,
    version,
    versionHash: hash,
    createdBy,
    rules: [
      {
        id: fixtureId('RULEPD351PAY', version),
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      },
    ],
  })
  return { id, hash }
}

/**
 * A draft with both reports bound to its current hash: everything `activate()` asks for.
 *
 * `attachDryRunReport` / `attachCompletenessReport` write the REPORT rows only (p0:476-520);
 * the `rule_set.dry_run_report_id` / `completeness_report_id` POINTERS that activation reads
 * are set here, the way `gates/p0/activation-guardrails.spec.ts`'s own `seedDryRunReport` /
 * `seedCleanCompletenessReport` do.
 */
async function seedDraftReadyToActivate(version: number, createdBy: string): Promise<Draft> {
  const draft = await seedDraft(version, createdBy)
  const dryRunId = await attachDryRunReport(draft.id, { by: createdBy, versionHash: draft.hash })
  await ownerPool().query('UPDATE rule_set SET dry_run_report_id = $2 WHERE id = $1', [
    draft.id,
    dryRunId,
  ])
  const completenessId = await attachCompletenessReport(draft.id, {
    by: createdBy,
    versionHash: draft.hash,
    errorCount: 0,
  })
  await ownerPool().query('UPDATE rule_set SET completeness_report_id = $2 WHERE id = $1', [
    draft.id,
    completenessId,
  ])
  return draft
}

/** The set that is already live, so a successful activation has something to supersede. */
async function seedActivePredecessor(): Promise<string> {
  const draft = await seedDraft(1, AUTHOR)
  await activateSeededRuleSet(draft.id, {
    by: ACTIVATOR,
    effectiveFrom: '2026-01-01',
    versionHash: draft.hash,
  })
  return draft.id
}

type SetWindow = { status: string; superseded_by: string | null; effective_from: string | null; effective_to: string | null }

async function windowOf(ruleSetId: string): Promise<SetWindow> {
  const { rows } = await ownerPool().query<SetWindow>(
    `SELECT status, superseded_by,
            effective_from::text AS effective_from, effective_to::text AS effective_to
       FROM rule_set WHERE id = $1`,
    [ruleSetId],
  )
  const row = rows[0]
  if (!row) throw new Error(`rule set ${ruleSetId} is missing`)
  return row
}

async function activationAudit(ruleSetId: string): Promise<Record<string, unknown> | undefined> {
  const { rows } = await ownerPool().query<{ after: Record<string, unknown> | null }>(
    `SELECT after FROM audit_event
      WHERE entity_type = 'rule_set' AND entity_id = $1 AND action = 'activate'
      ORDER BY at DESC LIMIT 1`,
    [ruleSetId],
  )
  return rows[0]?.after ?? undefined
}

// -------------------------------------------------------------------- common window world

/**
 * v1 `[effectiveFrom, v1To)` superseded and v2 `[v2From, NULL)` active, built by direct SQL
 * (never `activate()`), with deterministic windows. `order the writes` matters:
 * `rule_set_one_active_system` needs v1 out of `active` before v2 activates, and — once
 * `0406_*` lands — v1's `effective_to` must be CLOSED so v2 does not overlap it.
 */
async function seedWindowPair(options: {
  v1RuleId: string
  v2RuleId: string
  v1Multiplier: string
  v2Multiplier: string
  v1From?: string
  v2From: string
  v1To: string
  withPayModel?: boolean
}): Promise<{ v1: string; v2: string }> {
  const templates = await seedTemplates()
  const ph = templates.get('ph_multiplier')!
  const payModel = templates.get('pay_model')!

  const rulesFor = (ruleId: string, multiplier: string): RuleSpec[] => {
    const rules: RuleSpec[] = [
      {
        id: ruleId,
        kind: 'ph_multiplier',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: ph.id,
        parameters: { enabled: true, multiplier },
      },
    ]
    if (options.withPayModel === true) {
      rules.push({
        id: `${ruleId}-PAY`,
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        priority: 0,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      })
    }
    return rules
  }

  const v1From = options.v1From ?? '2026-01-01'
  const v1 = await seedDraftRuleSet({
    id: fixtureId('SETWINDOWV1', 1),
    name: 'window v1 (superseded)',
    version: 1,
    versionHash: 'hash-window-v1',
    rules: rulesFor(options.v1RuleId, options.v1Multiplier),
  })
  await activateSeededRuleSet(v1.id, { effectiveFrom: v1From, versionHash: 'hash-window-v1' })

  const v2 = await seedDraftRuleSet({
    id: fixtureId('SETWINDOWV2', 2),
    name: 'window v2 (active)',
    version: 2,
    versionHash: 'hash-window-v2',
    rules: rulesFor(options.v2RuleId, options.v2Multiplier),
  })

  // Supersede v1 and CLOSE its window in one write, before v2 goes active. The INV-15
  // trigger permits the lifecycle + `effective_*` columns (`0006:131-135`).
  await ownerPool().query(
    `UPDATE rule_set SET status = 'superseded', superseded_by = $2, effective_to = $3::date
      WHERE id = $1`,
    [v1.id, v2.id, options.v1To],
  )
  await activateSeededRuleSet(v2.id, { effectiveFrom: options.v2From, versionHash: 'hash-window-v2' })

  return { v1: v1.id, v2: v2.id }
}

/** The resolver's answer, or `undefined` when nothing resolves (the no-rule outcome). */
async function resolveOutcome(
  kind: RuleKind,
  subject: TargetingSubject,
  date: string,
): Promise<ExplainableResolution | undefined> {
  try {
    return await createResolver().resolve(kind, subject, date)
  } catch (error) {
    if (error instanceof NoRuleResolves) return undefined
    throw error
  }
}

const WINDOW_SUBJECT: TargetingSubject = { legal_entity: LEGAL_ENTITY, tags: [], date: '2026-05-15' }

describe('PD-351 case 1 · activate() closes the predecessor’s window at the successor’s effective_from', () => {
  it('the real service supersedes the predecessor and stamps effective_to = the new set’s effective_from (today())', async () => {
    await seedUser({ id: AUTHOR, login: 'pd351-author' })
    await seedUser({ id: ACTIVATOR, login: 'pd351-activator' })
    const previousId = await seedActivePredecessor()
    const draft = await seedDraftReadyToActivate(2, AUTHOR)

    const activated = await createActivationService().activate(draft.id, ACTIVATOR, REASON)
    const effectiveFrom = today()

    expect(activated.status, 'the draft must have activated').toBe('active')
    expect(activated.effectiveFrom, 'the new set is effective from today()').toBe(effectiveFrom)
    expect(activated.createdByDisplayName).toBe('pd351-author')
    expect(activated.activatedByDisplayName).toBe('pd351-activator')

    const successor = await windowOf(draft.id)
    expect(successor.status).toBe('active')
    expect(successor.effective_from).toBe(effectiveFrom)
    expect(successor.effective_to, 'the new set is open-ended').toBeNull()

    const previous = await windowOf(previousId)
    expect(previous.status, 'the predecessor is superseded').toBe('superseded')
    expect(previous.superseded_by, 'the chain names its successor').toBe(draft.id)
    expect(
      previous.effective_to,
      'v1 effective_to not closed on supersede — activate() must close the predecessor’s window ' +
        'at the successor’s effective_from (PD-351, spec §2.5): the window it governed would ' +
        'otherwise be left dangling at NULL, open through the successor',
    ).toBe(effectiveFrom)
  })

  it('POST /rule-sets/{id}/activate closes the window over HTTP, keeps the RuleSetRow shape and writes the activate audit event', async () => {
    const app = await createTestApp()
    try {
      await seedUser({ id: AUTHOR, login: 'pd351-http-author' })
      const previousId = await seedActivePredecessor()
      const draft = await seedDraftReadyToActivate(2, AUTHOR)
      const { agent, userAccountId } = await app.asStaff()

      const response = await (agent as Agent)
        .post(`/api/rule-sets/${draft.id}/activate`)
        .set('Idempotency-Key', 'pd351-http-activate')
        .send({ reason: REASON })

      expect(
        response.status,
        `POST /rule-sets/{id}/activate must answer 201 with the RuleSetRow — got ${response.status}: ${response.text}`,
      ).toBe(201)
      const body = response.body as RuleSetRow
      expect(Object.keys(body).toSorted(), 'the RuleSetRow shape must be unchanged').toEqual(
        [...RULE_SET_ROW_KEYS].toSorted(),
      )
      expect(body.status).toBe('active')
      expect(body.effectiveFrom).toBe(today())

      const previous = await windowOf(previousId)
      expect(previous.status).toBe('superseded')
      expect(previous.superseded_by).toBe(draft.id)
      expect(
        previous.effective_to,
        'v1 effective_to not closed on supersede over HTTP — activate() must close the ' +
          'predecessor’s window (PD-351)',
      ).toBe(today())

      const audited = await activationAudit(draft.id)
      expect(audited, 'the activate audit_event is missing').toBeDefined()
      expect(audited?.['status']).toBe('active')
      expect(audited?.['effective_from']).toBe(today())
      expect(audited?.['activated_by']).toBe(userAccountId)
    } finally {
      await app.close()
    }
  })
})

describe('PD-351 case 2 · the kernel resolver resolves across active AND superseded by window', () => {
  const V1_RULE = fixtureId('RULEWINDOWV1PH', 1)
  const V2_RULE = fixtureId('RULEWINDOWV2PH', 2)

  async function seed(): Promise<{ v1: string; v2: string }> {
    return seedWindowPair({
      v1RuleId: V1_RULE,
      v2RuleId: V2_RULE,
      v1Multiplier: '1.5000',
      v2Multiplier: '2.5000',
      v1From: '2026-01-01',
      v1To: '2026-06-01',
      v2From: '2026-06-01',
    })
  }

  it('2026-05-15 (inside v1’s superseded window) resolves v1’s rule and the v1 parameter', async () => {
    const { v1 } = await seed()
    const resolution = await resolveOutcome('ph_multiplier', WINDOW_SUBJECT, '2026-05-15')
    expect(
      resolution?.rule.id,
      'v1 must resolve for 2026-05-15 — its closed window [2026-01-01, 2026-06-01) still ' +
        'governs the date even though v1 is superseded (PD-351)',
    ).toBe(V1_RULE)
    expect(resolution?.rule.ruleSetId).toBe(v1)
    expect(resolution?.parameters.multiplier).toBe('1.5000')
  })

  it('2026-06-01 (the boundary) resolves v2’s rule — positive control', async () => {
    const { v2 } = await seed()
    const resolution = await resolveOutcome('ph_multiplier', WINDOW_SUBJECT, '2026-06-01')
    expect(resolution?.rule.id, 'v2 is effective from 2026-06-01').toBe(V2_RULE)
    expect(resolution?.rule.ruleSetId).toBe(v2)
    expect(resolution?.parameters.multiplier).toBe('2.5000')
  })

  it('2026-05-31 (the last day of v1’s window) resolves v1, not v2', async () => {
    const { v1 } = await seed()
    const resolution = await resolveOutcome('ph_multiplier', WINDOW_SUBJECT, '2026-05-31')
    expect(
      resolution?.rule.id,
      '2026-05-31 is inside v1’s half-open window [2026-01-01, 2026-06-01) — it must resolve ' +
        'v1, never v2 (PD-351)',
    ).toBe(V1_RULE)
    expect(resolution?.rule.ruleSetId).toBe(v1)
    expect(resolution?.parameters.multiplier).toBe('1.5000')
  })

  it('2025-12-31 (before the first window) resolves neither v1 nor v2 — positive control', async () => {
    const { v1, v2 } = await seed()
    const resolution = await resolveOutcome('ph_multiplier', WINDOW_SUBJECT, '2025-12-31')
    expect(
      resolution,
      'a date before the first activated set’s effective_from resolves nothing — the truthful ' +
        'answer (PD-351), never v1 and never v2',
    ).toBeUndefined()
    expect(resolution?.rule.ruleSetId).not.toBe(v1)
    expect(resolution?.rule.ruleSetId).not.toBe(v2)
  })
})

// ------------------------------------------------------- case 3 · the classification runner

type ClassificationWorld = {
  legalEntityId: string
  personId: string
  contractId: string
  departmentId: string
  v1: string
  v2: string
}

/**
 * The seven kinds a run resolves, authored the way `rule-activation-whole-population-run
 * .spec.ts` authors them, so a run completes. Rule ids carry the prefix so v1 (the shipped
 * `seedSystemRuleSet` layer) and v2 never collide on `rule`’s primary key.
 */
function classificationRuleSpecs(prefix: string): RuleSpec[] {
  const legalEntityTarget = target('legal_entity', 'eq', LEGAL_ENTITY)
  const spec = (kind: RuleKind, parameters: Record<string, unknown>): RuleSpec => ({
    id: `RULE-PD351-${prefix}-${kind.replaceAll('_', '').toUpperCase()}`,
    kind,
    targeting: legalEntityTarget,
    scopeLevel: SCOPE_LEVELS.system,
    templateId: templateId(kind),
    parameters,
  })
  return [
    spec('classification_source', { enabled: true, source: 'roster_comparison', standard_day_hours: null }),
    spec('midnight_ph', { enabled: true, split: 'split_at_midnight', bucket_source: 'overtime_first' }),
    spec('ot_authorization', { enabled: true, mode: 'required' }),
    spec('ot_rule', {
      enabled: true,
      basic_denominator: '1.0000',
      premium_denominator: '1.0000',
      basic_hourly: '1.0000',
      premium_flat_hourly: '1.2500',
    }),
    spec('rest_day_multiplier', { enabled: true, multiplier: '1.2500' }),
    spec('ph_multiplier', { enabled: true, multiplier: '1.5000' }),
    spec('qualifying_day', { enabled: true, rule: 'any_basic_hours' }),
  ]
}

/**
 * The shipped v1 layer active `[2026-01-01, v1To)` superseded, and a v2 carrying the same
 * seven kinds active `[v2From, NULL)` — built by direct SQL, never `activate()` (PD-351).
 */
async function seedClassificationBase(options: {
  v1To: string
  v2From: string
}): Promise<ClassificationWorld> {
  await seedAttendanceRuleLayer()
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM rule_set WHERE kind = 'system' AND status = 'active'`,
  )
  const v1 = rows[0]?.id
  if (!v1) throw new Error('PD-351: the shipped active system set is missing after seedAttendanceRuleLayer()')

  const v2 = await seedDraftRuleSet({
    id: fixtureId('SETPD351CLS2', 2),
    name: 'pd351 classification window v2',
    version: 2,
    versionHash: 'hash-pd351-cls-v2',
    rules: classificationRuleSpecs('WINDOWV2'),
  })
  await ownerPool().query(
    `UPDATE rule_set SET status = 'superseded', superseded_by = $2, effective_to = $3::date
      WHERE id = $1`,
    [v1, v2.id, options.v1To],
  )
  await activateSeededRuleSet(v2.id, { effectiveFrom: options.v2From, versionHash: 'hash-pd351-cls-v2' })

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
  return {
    legalEntityId: org.legalEntityId,
    personId: person.id,
    contractId: contract.id,
    departmentId: org.openDepartmentId,
    v1,
    v2: v2.id,
  }
}

type RunRow = {
  id: string
  trigger_kind: string
  scope_ref: string
  period: string
  status: string
  rule_set_id: string
  record_count: number
}

async function runById(runId: string): Promise<RunRow | undefined> {
  const { rows } = await ownerPool().query<RunRow>(
    `SELECT id, trigger_kind, scope_ref, period, status, rule_set_id, record_count
       FROM classification_run WHERE id = $1`,
    [runId],
  )
  return rows[0]
}

type DayRow = { attendance_record_id: string; entry_date: string; rule_set_id: string; rule_set_version: number }

async function dayRowFor(recordId: string): Promise<DayRow | undefined> {
  const { rows } = await ownerPool().query<DayRow>(
    `SELECT attendance_record_id, entry_date::text AS entry_date, rule_set_id, rule_set_version
       FROM day_classification WHERE attendance_record_id = $1`,
    [recordId],
  )
  return rows[0]
}

describe('PD-351 case 3 · the classification runner and live path resolve per record date', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('period=2026-05 resolves the superseded v1 (run + day row) — today 500 NoActiveRuleSetError', async () => {
    const world = await seedClassificationBase({ v1To: '2026-06-01', v2From: '2026-06-01' })
    await seedRosterCoverFixture({ contractIds: [world.contractId], period: '2026-05', hours: 8 })
    const may = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: '2026-05-20',
      payableSeconds: 10 * HOUR,
    })
    const { agent } = await app.asStaff()

    const response = await (agent as Agent)
      .post(`/api/classification/run?scope=department&ref=${world.departmentId}&period=2026-05`)
      .set('Idempotency-Key', 'pd351-may-run')
      .send({})
    expect(
      response.status,
      'the May run must answer 200 by resolving the superseded-but-governing v1 for 2026-05-01, ' +
        `not 500 NoActiveRuleSetError — got ${response.status}: ${response.text}`,
    ).toBe(200)

    const run = await runById((response.body as { run_id: string }).run_id)
    expect(run?.status, 'the May run completes').toBe('complete')
    expect(run?.record_count, 'the May run processes exactly the May record').toBe(1)
    expect(
      run?.rule_set_id,
      'the May run row must be filed against v1 — the set effective on the window’s start ' +
        '(ruleSetDate = 2026-05-01), even though v1 is superseded (PD-351)',
    ).toBe(world.v1)

    const day = await dayRowFor(may.id)
    expect(
      day?.rule_set_id,
      'the May day_classification row must carry v1 — the record dated 2026-05-20 must ' +
        'classify nothing otherwise (PD-351)',
    ).toBe(world.v1)
    expect(day?.rule_set_version).toBe(1)
  })

  it('period=2026-06 resolves the active v2 (run + day row) — positive control', async () => {
    const world = await seedClassificationBase({ v1To: '2026-06-01', v2From: '2026-06-01' })
    await seedRosterCoverFixture({ contractIds: [world.contractId], period: '2026-06', hours: 8 })
    const june = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: '2026-06-20',
      payableSeconds: 10 * HOUR,
    })
    const { agent } = await app.asStaff()

    const response = await (agent as Agent)
      .post(`/api/classification/run?scope=department&ref=${world.departmentId}&period=2026-06`)
      .set('Idempotency-Key', 'pd351-june-run')
      .send({})
    expect(response.status, `the June control run must answer 200 — got ${response.status}: ${response.text}`).toBe(200)

    const run = await runById((response.body as { run_id: string }).run_id)
    expect(run?.status).toBe('complete')
    expect(run?.record_count).toBe(1)
    expect(run?.rule_set_id, 'the June run resolves the active v2').toBe(world.v2)

    const day = await dayRowFor(june.id)
    expect(day?.rule_set_id).toBe(world.v2)
    expect(day?.rule_set_version).toBe(2)
  })

  it('PUT /attendance/{id} on a May record opens an attendance_change run against v1', async () => {
    const world = await seedClassificationBase({ v1To: '2026-06-01', v2From: '2026-06-01' })
    await seedRosterCoverFixture({ contractIds: [world.contractId], period: '2026-05', hours: 8 })
    // The staff account comes FIRST, because a `supervisor_typed` segment must name its acceptor
    // (R1/R5, `punch_pair_acceptance_is_recorded`) and the fixture resolves «some active staff
    // account in this legal entity» rather than inventing one.
    const { agent, userAccountId } = await app.asStaff()
    // WHY THE DAY IS TYPED RATHER THAN DERIVED — and it is R7 doing the forcing, not a fixture
    // preference. This case used to seed `payableSeconds`/`deviceSeconds` and name no instants,
    // which pre-cut-over wrote hours on the row and nothing else. Post-cut-over a record must be
    // segment-backed (R1, owner ruling 1), so the fixture gives it a real segment — a `device`
    // one, because that is the shape it derives by default. And a from-to re-time over DEVICE
    // evidence is refused by R7 with 409 «استخدم T-6»: PD-256/618/619 were amended so that
    // superseding device evidence is a T-6 act and only a T-6 act. The old case died on that
    // refusal before the runner was ever asked, which is the correct product behaviour and the
    // wrong subject for this case.
    //
    // A SUPERVISOR-TYPED day is the subject that fits. The re-time arm's whole point is
    // correcting a person's own claim, so a typed day is what it is for, and the two are on the
    // same endpoint this case has always used. The 12 h → 9 h move is a SHORTENING, so R8's
    // ceiling («a typed edit may not lengthen the day past its evidence») stays satisfied.
    //
    // THE SEEDED START IS 07:00, NOT 08:00, and that is a constraint rather than a preference:
    // `punch_pair_one_manual_per_person_start` is UNIQUE on `(person_id, entry_date, in_at)`
    // for every row with no `in_event_id` and no supersede, and it is an IMMEDIATE index (only
    // 1151's exclusion constraint is `DEFERRABLE`). A re-time that opens at the same clock the
    // standing typed segment already holds is therefore refused at its own INSERT with 23505,
    // before the supersede that would have freed the key. Moving the re-time's start is not
    // available — 08:00 → 17:00 is the payload the case has always sent and the hours are not
    // what it measures — so the SEED moves instead.
    const may = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: '2026-05-20',
      payableSeconds: 10 * HOUR,
      segments: [
        {
          inAt: '2026-05-20T07:00:00+03:00',
          outAt: '2026-05-20T20:00:00+03:00',
          origin: 'supervisor_typed',
          acceptedBy: userAccountId,
        },
      ],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PD351WRITE' })

    const response = await (agent as Agent)
      .put(`/api/attendance/${may.id}`)
      .send({
        // PD-673 R8: `PUT /attendance/{id}` no longer takes a payable target — the re-time arm
        // is all it has. The subject of this case is WHICH rule set the run the write opens
        // resolves (v1, the window the May day sits in), not that the hours were stated as a
        // total, so 08:00 → 17:00 is a real re-time of the typed 08:00 → 20:00 above and keeps
        // the `attendance_change` dispatch this case measures.
        kind: 'repair',
        in_at: '08:00',
        out_at: '17:00',
        reason_code_id: reasonCodeId,
        note: 'تصحيح وقت الحضور',
        expected_version: may.version,
      })
    expect(
      response.status,
      `the attendance write must succeed and classify — got ${response.status}: ${response.text}`,
    ).toBe(200)

    const { rows } = await ownerPool().query<{ rule_set_id: string; record_count: number; status: string }>(
      `SELECT rule_set_id, record_count, status FROM classification_run
        WHERE trigger_kind = 'attendance_change' AND scope_ref = $1`,
      [may.id],
    )
    expect(
      rows.length,
      'the attendance write must open an attendance_change run against v1 — today the May record ' +
        'resolves no set, so the «no set ⇒ no run» rule silently classifies nothing (PD-351, Q-P4-2)',
    ).toBe(1)
    expect(rows[0]?.rule_set_id, 'the attendance_change run must resolve the superseded v1').toBe(world.v1)
    expect(rows[0]?.record_count).toBe(1)
    expect(rows[0]?.status).toBe('complete')
  })

  it('a mixed September month resolves each day by its own set and files the run against the window start (v1)', async () => {
    const world = await seedClassificationBase({ v1To: '2026-09-16', v2From: '2026-09-16' })
    await seedRosterCoverFixture({ contractIds: [world.contractId], period: '2026-09', hours: 8 })
    const tenth = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: '2026-09-10',
      payableSeconds: 10 * HOUR,
    })
    const twentieth = await seedAttendanceRecordFixture({
      employmentContractId: world.contractId,
      departmentId: world.departmentId,
      entryDate: '2026-09-20',
      payableSeconds: 10 * HOUR,
    })
    const { agent } = await app.asStaff()

    const response = await (agent as Agent)
      .post(`/api/classification/run?scope=department&ref=${world.departmentId}&period=2026-09`)
      .set('Idempotency-Key', 'pd351-september-run')
      .send({})
    expect(
      response.status,
      'the September run must answer 200 — the window’s start 2026-09-01 must resolve the ' +
        `superseded v1 — got ${response.status}: ${response.text}`,
    ).toBe(200)

    const run = await runById((response.body as { run_id: string }).run_id)
    expect(run?.status).toBe('complete')
    expect(run?.record_count, 'both September records are in the run').toBe(2)
    expect(
      run?.rule_set_id,
      'the run is filed against v1, the set effective on the window’s start (ruleSetDate, ' +
        'runner.ts P4-FIX-12b) — v2 goes live mid-month',
    ).toBe(world.v1)

    const dayTenth = await dayRowFor(tenth.id)
    expect(
      dayTenth?.rule_set_id,
      'the 2026-09-10 record resolves v1 by its own date (inside v1’s superseded window)',
    ).toBe(world.v1)
    expect(dayTenth?.rule_set_version).toBe(1)

    const dayTwentieth = await dayRowFor(twentieth.id)
    expect(
      dayTwentieth?.rule_set_id,
      'the 2026-09-20 record resolves v2 by its own date (inside v2’s window)',
    ).toBe(world.v2)
    expect(dayTwentieth?.rule_set_version).toBe(2)
  })
})

// ------------------------------------------- case 4 · the flip and the site-profile apply

describe('PD-351 case 4 · the flip pay impact and the site-profile apply use the same law', () => {
  it('PgRuleSetService.activeFor resolves v1 for 2026-05-15 (superseded) and v2 for 2026-06-01 (active)', async () => {
    const entityId = await defaultLegalEntityId()
    const { v1, v2 } = await seedWindowPair({
      v1RuleId: fixtureId('RULEWINDOWAF1', 1),
      v2RuleId: fixtureId('RULEWINDOWAF2', 2),
      v1Multiplier: '1.5000',
      v2Multiplier: '2.5000',
      v1From: '2026-01-01',
      v1To: '2026-06-01',
      v2From: '2026-06-01',
    })

    let may: RuleSetRow | undefined
    let mayError: Error | undefined
    try {
      may = await createRuleSetService().activeFor(entityId, '2026-05-15')
    } catch (error) {
      mayError = error as Error
    }
    expect(
      may?.id,
      'activeFor(2026-05-15) must return superseded v1 — today it THROWS «no active system ' +
        `rule set» (${mayError?.message ?? 'no row'}); PD-351 makes «active on a date» a window test`,
    ).toBe(v1)

    const june = await createRuleSetService().activeFor(entityId, '2026-06-01')
    expect(june.id, 'activeFor(2026-06-01) returns the active v2').toBe(v2)
  })

  it('the flip pay impact is indicative for a May date under a superseded v1 (and for June under v2)', async () => {
    await seedWindowPair({
      v1RuleId: fixtureId('RULEWINDOWFL1', 1),
      v2RuleId: fixtureId('RULEWINDOWFL2', 2),
      v1Multiplier: '1.5000',
      v2Multiplier: '2.5000',
      v1From: '2026-01-01',
      v1To: '2026-06-01',
      v2From: '2026-06-01',
      withPayModel: true,
    })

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

    const evaluator = createPayImpactEvaluator()
    const results = await evaluator.indicative(
      contract.id,
      ['2026-05', '2026-06'],
      { rosterPatternId: 'before' },
      { rosterPatternId: 'after' },
    )

    const may = results[0]
    const june = results[1]
    expect(
      may?.status,
      'the flip pay impact for a May date must resolve the superseded v1 and be `indicative` — ' +
        `today it is \`${String(may?.status)}\` (${String(may?.reason)}); PD-351 (Q-P4-2)`,
    ).toBe('indicative')
    expect(may?.amount_before).not.toBeNull()
    expect(june?.status, 'the June control resolves the active v2 and is indicative').toBe('indicative')
  })
})

// ------------------------------------------------------- case 5 · the schema EXCLUDE rail

async function sqlStateOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run()
    return undefined
  } catch (error) {
    if (error !== null && typeof error === 'object' && 'code' in error) {
      const code = (error as { code?: unknown }).code
      return typeof code === 'string' ? code : undefined
    }
    return undefined
  }
}

describe('PD-351 case 5 · two system sets can never govern one date (migration 0406 EXCLUDE)', () => {
  async function seedWindows(): Promise<{ v1: string; v2: string }> {
    return seedWindowPair({
      v1RuleId: fixtureId('RULEWINDOWEX1', 1),
      v2RuleId: fixtureId('RULEWINDOWEX2', 2),
      v1Multiplier: '1.5000',
      v2Multiplier: '2.5000',
      v1From: '2026-01-01',
      v1To: '2026-06-01',
      v2From: '2026-06-01',
    })
  }

  it('UPDATE v1.effective_to = 2026-07-01 (overlapping v2) is REFUSED with 23P01', async () => {
    const { v1 } = await seedWindows()
    const code = await sqlStateOf(() =>
      ownerPool().query(`UPDATE rule_set SET effective_to = '2026-07-01' WHERE id = $1`, [v1]),
    )
    expect(
      code,
      'stretching a superseded set over its successor’s window must be refused with SQLSTATE ' +
        '23P01 (exclusion_violation) — migration 0406_* adds an EXCLUDE over ' +
        '(legal_entity_id, daterange(effective_from, effective_to, \'[)\')) for system sets in ' +
        '{active, superseded} (PD-351). Today the UPDATE succeeds',
    ).toBe('23P01')
  })

  it('UPDATE v1.effective_to = NULL (open-ending v1 over v2) is REFUSED with 23P01', async () => {
    const { v1 } = await seedWindows()
    const code = await sqlStateOf(() =>
      ownerPool().query(`UPDATE rule_set SET effective_to = NULL WHERE id = $1`, [v1]),
    )
    expect(
      code,
      're-opening a superseded set’s window so it overlaps its successor must be refused with ' +
        'SQLSTATE 23P01 (PD-351)',
    ).toBe('23P01')
  })

  it('rule_set_one_active_system still refuses a second active system set with 23505 — positive control', async () => {
    await seedWindows()
    const templates = await seedTemplates()
    const ph = templates.get('ph_multiplier')!.id
    const third = await seedDraftRuleSet({
      id: fixtureId('SETWINDOWV3', 3),
      name: 'window v3 (second active)',
      version: 3,
      versionHash: 'hash-window-v3',
      rules: [
        {
          id: fixtureId('RULEWINDOWV3PH', 3),
          kind: 'ph_multiplier',
          targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: ph,
          parameters: { enabled: true, multiplier: '3.5000' },
        },
      ],
    })
    // A window that does NOT overlap v1/v2, so only the partial unique index can bite
    // (isolates the index from the EXCLUDE the migration adds).
    await ownerPool().query(`UPDATE rule_set SET effective_to = '2025-01-01' WHERE id = $1`, [third.id])

    const code = await sqlStateOf(() => activateSeededRuleSet(third.id, { effectiveFrom: '2024-01-01' }))
    expect(
      code,
      'rule_set_one_active_system must still refuse a second `status = active` system set for ' +
        'the entity with SQLSTATE 23505 (PD-351 keeps «one CURRENT set»)',
    ).toBe('23505')
  })
})
