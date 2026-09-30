import { SCOPE_LEVELS, type BillingRunScope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { templateId } from '../../../db/seed/templates.js'
import {
  createActivationService,
  createRuleSetService,
  type RuleSetRow,
} from '../../../src/kernel/rules/index.js'
import { EventsController } from '../../../src/platform/sse.js'
import {
  billingClassificationIncomplete,
  readBillingClassificationGaps,
} from '../../../src/money/billing/run/classification-gate.js'
import { today } from '../../../src/platform/time.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import {
  fixtureId,
  seedDraftRuleSet,
  seedUser,
  target,
  type RuleSpec,
} from '../../fixtures/p0/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'

/**
 * F3 — rule activation commits the active set with queued live department-month work. Tests
 * assert that activation itself opens no run, the request names the scope and activator, and
 * an explicit drain produces a `rule_activation` run with the same counters, traces, halts,
 * and SSE lifecycle expected from the former synchronous path. Proposed and closed months are
 * excluded from queued work; the audit and RuleSetRow report the queued scopes and skips.
 *
 * A predecessor system set is seeded before each activation so a monthly request can resolve
 * historical records by their own entry dates while the newly activated set governs later
 * dates in the same month. A halt remains a completed run fact and never refuses activation.
 */

const HOUR = 3600
const LEGAL_ENTITY_CODE = 'TAJWAL'
const REASON = 'اعتماد نسخة القواعد بعد التشغيل التجريبي — P4-FIX-12b'

/**
 * `0402:145-146` and `contracts/src/classification/source.ts:104` both say the stored
 * vocabulary is `'complete'` (the sibling gate spec `run-halts.spec.ts:227` asserts it for a
 * manual run). The brief's prose writes «`status = 'completed'`»; that value is not in the
 * CHECK, so the assertion below pins the schema's word, `'complete'`.
 */
const RUN_STATUS_COMPLETE = 'complete'

const AUTHOR = fixtureId('F12BWHO', 1)
const ACTIVATOR = fixtureId('F12BDOER', 2)
const FORKER = fixtureId('F12BFORK', 3)

const TIE_OT_A = 'RULE-P4-FIX12B-OT-A'
const TIE_OT_B = 'RULE-P4-FIX12B-OT-B'

/**
 * The `RuleSetRow` shape the activate route returns (`kernel/rules/index.ts:34-55`).
 *
 * Classification freshness (30 Sep 2026) widened this ONLY on `activate()`'s own return
 * value (never on a plain GET/list read): `reprocessing` reports department-months queued
 * and proposed/closed periods skipped. The records repaid and classified are later drain
 * outcomes; every other key and value shape stays the same as the activation route's
 * RuleSetRow contract.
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
  'queuedClassificationScopes',
]

// ------------------------------------------------------------------ the clock, never hard-coded

/**
 * The current business month in Asia/Amman. The brief insists the month be DERIVED: the
 * activation stamps `effective_from = today()`, so a hard-coded month would describe a
 * different world on the day after it was written.
 */
function currentPeriod(): string {
  return today().slice(0, 7)
}

/** The `YYYY-MM` immediately before `period`. */
function previousPeriod(period: string): string {
  const [year, month] = period.split('-').map(Number)
  if (!year || !month) throw new Error(`previousPeriod: ${period} is not a yyyy-MM period`)
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`
}

// ------------------------------------------------------------------ the classification rule layer

const LEGAL_ENTITY_TARGET = target('legal_entity', 'eq', LEGAL_ENTITY_CODE)

/**
 * One system-scope rule of every kind the runner resolves (the seven of `spec.md` §2.1 /
 * §2.10), copied from `run-halts.spec.ts`'s own authored layer — the one proven to resolve
 * without halting. Pointed at the CURRENT template version through `templateId(kind)`.
 */
function baseClassificationRules(): RuleSpec[] {
  return [
    {
      id: 'RULE-P4-FIX12B-SOURCE',
      kind: 'classification_source',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('classification_source'),
      parameters: { enabled: true, source: 'roster_comparison', standard_day_hours: null },
    },
    {
      id: 'RULE-P4-FIX12B-MIDNIGHT',
      kind: 'midnight_ph',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('midnight_ph'),
      parameters: { enabled: true, split: 'split_at_midnight', bucket_source: 'overtime_first' },
    },
    {
      id: 'RULE-P4-FIX12B-OTAUTH',
      kind: 'ot_authorization',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('ot_authorization'),
      parameters: { enabled: true, mode: 'required' },
    },
    {
      id: 'RULE-P4-FIX12B-OTRULE',
      kind: 'ot_rule',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('ot_rule'),
      parameters: {
        enabled: true,
        basic_denominator: '1.0000',
        premium_denominator: '1.0000',
        basic_hourly: '1.0000',
        premium_flat_hourly: '1.2500',
      },
    },
    {
      id: 'RULE-P4-FIX12B-REST',
      kind: 'rest_day_multiplier',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('rest_day_multiplier'),
      parameters: { enabled: true, multiplier: '1.2500' },
    },
    {
      id: 'RULE-P4-FIX12B-PH',
      kind: 'ph_multiplier',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('ph_multiplier'),
      parameters: { enabled: true, multiplier: '1.5000' },
    },
    {
      id: 'RULE-P4-FIX12B-QUALIFYING',
      kind: 'qualifying_day',
      targeting: LEGAL_ENTITY_TARGET,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: templateId('qualifying_day'),
      parameters: { enabled: true, rule: 'any_basic_hours' },
    },
  ]
}

/** A person-scope `ot_rule` — two of these at the same scope and priority tie (§2.2). */
function tieRule(id: string, personId: string, flatHourly: string): RuleSpec {
  return {
    id,
    kind: 'ot_rule',
    targeting: { all: [{ attr: 'person', op: 'in', value: [personId] }] },
    scopeLevel: SCOPE_LEVELS.person,
    priority: 0,
    templateId: templateId('ot_rule'),
    parameters: {
      enabled: true,
      basic_denominator: '1.0000',
      premium_denominator: '1.0000',
      basic_hourly: flatHourly,
      premium_flat_hourly: flatHourly,
    },
  }
}

// ------------------------------------------------------------------ the world

type ActivationWorld = {
  legalEntityId: string
  setId: string
  versionHash: string
  currentPeriod: string
  earlierPeriod: string
  currentRecordCount: number
  departmentId: string
  contractIds: string[]
  authorId: string
  activatorId: string
  /** The tied subject and its contract, only when the world was seeded with an ambiguity. */
  tiedPersonId: string | null
  tiedContractId: string
  safeContractId: string
}

/**
 * A world that can actually be activated through the real service: author + a separate
 * activator (segregation of duties, PRD §7.3), a dry-run report and a zero-error
 * completeness report bound to the set's CURRENT `version_hash` (guardrails 3a/3b).
 *
 * Records live in the CURRENT month (dated `today()`, on or after the activation's
 * `effective_from`) and in a PREVIOUS month, so «per period with records» is observable and
 * «before `effective_from`» is provably not run.
 */
async function seedActivationWorld(options: {
  setId: string
  version: number
  withTie?: boolean
}): Promise<ActivationWorld> {
  // A monthly request classifies each record by its own entry_date. Seed the predecessor
  // ruleset that governs dates before today's activation so the full month window is valid.
  await seedAttendanceRuleLayer()

  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const personOne = await seedPersonFixture({ n: 1, nameAr: 'صاحب قاعدة متعارضة' })
  const personTwo = await seedPersonFixture({ n: 2, nameAr: 'عامل بلا تعارض' })
  const contractOne = await seedContractFixture({
    n: 1,
    personId: personOne.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
    effectiveFrom: '2025-01-01',
  })
  const contractTwo = await seedContractFixture({
    n: 2,
    personId: personTwo.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
    effectiveFrom: '2025-01-01',
  })

  const period = currentPeriod()
  const earlier = previousPeriod(period)
  await seedRosterCoverFixture({ contractIds: [contractOne.id, contractTwo.id], period, hours: 8 })
  await seedRosterCoverFixture({
    contractIds: [contractOne.id, contractTwo.id],
    period: earlier,
    hours: 8,
  })

  const todayDate = today()
  await seedAttendanceRecordFixture({
    employmentContractId: contractOne.id,
    departmentId: org.openDepartmentId,
    entryDate: todayDate,
    payableSeconds: 10 * HOUR,
  })
  await seedAttendanceRecordFixture({
    employmentContractId: contractTwo.id,
    departmentId: org.openDepartmentId,
    entryDate: todayDate,
    payableSeconds: 10 * HOUR,
  })
  // The earlier-month record: in the entity, but before the activation month, so it must
  // never be run nor classified.
  await seedAttendanceRecordFixture({
    employmentContractId: contractOne.id,
    departmentId: org.openDepartmentId,
    entryDate: `${earlier}-15`,
    payableSeconds: 10 * HOUR,
  })

  const author = await seedUser({ id: AUTHOR, login: 'fix12b-author' })
  const activator = await seedUser({ id: ACTIVATOR, login: 'fix12b-activator' })

  const rules = baseClassificationRules()
  if (options.withTie === true) {
    rules.push(tieRule(TIE_OT_A, personOne.id, '2.0000'))
    rules.push(tieRule(TIE_OT_B, personOne.id, '3.0000'))
  }

  const draft = await seedDraftRuleSet({
    id: options.setId,
    name: `fix12b v${options.version}`,
    version: options.version,
    createdBy: author.id,
    rules,
  })

  // The STORED hash activation compares reports against. It must be the CONTENT hash
  // (`hashRules`, which excludes rule ids) so a byte-faithful fork hashes identically.
  const versionHash = await createRuleSetService().versionHash(draft.id)
  await ownerPool().query('UPDATE rule_set SET version_hash = $2 WHERE id = $1', [
    draft.id,
    versionHash,
  ])
  await seedDryRunReport({ ruleSetId: draft.id, versionHash, nonce: options.version })
  await seedCleanCompletenessReport({ ruleSetId: draft.id, versionHash, nonce: options.version })

  return {
    legalEntityId: org.legalEntityId,
    setId: draft.id,
    versionHash,
    currentPeriod: period,
    earlierPeriod: earlier,
    currentRecordCount: 2,
    departmentId: org.openDepartmentId,
    contractIds: [contractOne.id, contractTwo.id],
    authorId: author.id,
    activatorId: activator.id,
    tiedPersonId: options.withTie === true ? personOne.id : null,
    tiedContractId: contractOne.id,
    safeContractId: contractTwo.id,
  }
}

// ------------------------------------------------------------------ report fixtures
//
// Hand-rolled the way `gates/p0/activation-guardrails.spec.ts` does it: `fixtures/p0`'s
// builders do not set the `rule_set.dry_run_report_id` / `completeness_report_id` pointers
// that activation's guardrails read.

async function seedDryRunReport(options: {
  ruleSetId: string
  versionHash: string
  nonce: number
}): Promise<void> {
  const id = fixtureId('F12BDRY', options.nonce)
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status)
     VALUES ($1, $2, $3, $4, $5, 'complete')`,
    [id, options.ruleSetId, options.versionHash, currentPeriod(), AUTHOR],
  )
  await ownerPool().query('UPDATE rule_set SET dry_run_report_id = $2 WHERE id = $1', [
    options.ruleSetId,
    id,
  ])
}

async function seedCleanCompletenessReport(options: {
  ruleSetId: string
  versionHash: string
  nonce: number
}): Promise<void> {
  const id = fixtureId('F12BCMPL', options.nonce)
  await ownerPool().query(
    `INSERT INTO completeness_report
       (id, rule_set_id, version_hash, ran_by, cohort_count, error_count, warning_count, rows)
     VALUES ($1, $2, $3, $4, 12, 0, 0, '[]'::jsonb)`,
    [id, options.ruleSetId, options.versionHash, AUTHOR],
  )
  await ownerPool().query('UPDATE rule_set SET completeness_report_id = $2 WHERE id = $1', [
    options.ruleSetId,
    id,
  ])
}

// ------------------------------------------------------------------ read-back helpers

type RunRow = {
  id: string
  scope_kind: string
  scope_ref: string
  period: string
  trigger_kind: string
  triggered_by: string | null
  status: string
  rule_set_id: string
  record_count: number
  changed_count: number
  unchanged_count: number
  halted_count: number
  halts: Array<Record<string, unknown>>
}

async function runsFor(ruleSetId: string): Promise<RunRow[]> {
  const { rows } = await ownerPool().query<RunRow>(
    `SELECT cr.id, cr.scope_kind, cr.scope_ref, cr.period, cr.trigger_kind, cr.triggered_by,
            cr.status, cr.rule_set_id, cr.record_count, cr.changed_count, cr.unchanged_count,
            cr.halted_count, cr.halts
       FROM classification_run cr
       JOIN classification_request req ON req.run_id = cr.id
      WHERE (req.source_kind = 'rule_activation' OR 'rule_activation' = ANY(req.source_kinds))
        AND (req.source_ref = $1 OR $1 = ANY(req.source_refs))
      ORDER BY cr.period, cr.id`,
    [ruleSetId],
  )
  return rows
}

async function traceCount(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>(
    'SELECT count(*)::text AS n FROM resolution_trace',
  )
  return Number(rows[0]?.n ?? '0')
}

/** The latest `activate` audit event for the set, or `undefined` when none was written. */
async function activationAudit(
  ruleSetId: string,
): Promise<Record<string, unknown> | undefined> {
  const { rows } = await ownerPool().query<{ after: Record<string, unknown> | null }>(
    `SELECT after FROM audit_event
      WHERE entity_type = 'rule_set' AND entity_id = $1 AND action = 'activate'
      ORDER BY at DESC
      LIMIT 1`,
    [ruleSetId],
  )
  return rows[0]?.after ?? undefined
}

describe('P4-FIX-12b · rule activation queues live department-month classification', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('queues the live scope on activation, then drains one rule_activation run for its record month', async () => {
    const world = await seedActivationWorld({ setId: fixtureId('SETF12B', 1), version: 4 })
    await createClassificationRunner().run(
      { scope: 'department', ref: world.departmentId, period: world.currentPeriod },
      {
        actorId: world.activatorId,
        actorRole: 'payroll_accountant',
        realm: 'staff',
        requestId: fixtureId('F12BPRE', 1),
      },
    )

    const activated = await createActivationService().activate(
      world.setId,
      world.activatorId,
      REASON,
    )
    expect(activated.status, 'the draft must have activated').toBe('active')
    expect(activated.createdByDisplayName).toBe('fix12b-author')
    expect(activated.activatedByDisplayName).toBe('fix12b-activator')

    const runsBeforeDrain = await runsFor(world.setId)
    expect(
      runsBeforeDrain,
      'activation commits queued work before any classification run starts',
    ).toHaveLength(0)
    const { rows: requests } = await ownerPool().query<{
      status: string
      source_kind: string
      scope_kind: string
      scope_ref: string
      period: string
    }>(
      `SELECT status, source_kind, scope_kind, scope_ref, period::text AS period
         FROM classification_request
        WHERE legal_entity_id = $1 AND scope_kind = 'department' AND scope_ref = $2
          AND period = $3`,
      [world.legalEntityId, world.departmentId, world.currentPeriod],
    )
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ status: 'pending', source_kind: 'rule_activation' })
    const { rows: coverageBeforeDrain } = await ownerPool().query<{ missing: number; stale: number }>(
      `SELECT missing, stale FROM classification_coverage($1::text[], $2::date,
         (date_trunc('month', $2::date) + interval '1 month - 1 day')::date)`,
      [world.contractIds, `${world.currentPeriod}-01`],
    )
    expect(coverageBeforeDrain[0]!.missing + coverageBeforeDrain[0]!.stale).toBeGreaterThan(0)
    const { rows: billingCandidates } = await ownerPool().query<{
      id: string
      employment_contract_id: string
    }>(
      `SELECT id, employment_contract_id FROM attendance_record
        WHERE employment_contract_id = ANY($1::text[])
          AND to_char(entry_date, 'YYYY-MM') = $2`,
      [world.contractIds, world.currentPeriod],
    )
    const billingScope: BillingRunScope = {
      department_id: world.departmentId,
    }
    const billingGaps = await withTransaction((tx) =>
      readBillingClassificationGaps(
        tx,
        world.legalEntityId,
        billingScope,
        world.currentPeriod,
        billingCandidates,
      ),
    )
    expect(billingGaps, 'billing reads the new rule-set drift before the drain').toMatchObject({
      status: 'stale',
      records: world.currentRecordCount,
      missing: 0,
      stale: world.currentRecordCount,
    })
    expect(() => {
      if (billingGaps) throw billingClassificationIncomplete(billingGaps)
    }).toThrowError(
      expect.objectContaining({ code: 'ClassificationIncomplete', status: 409 }),
    )

    await drainClassificationRequests()
    const runs = await runsFor(world.setId)
    const { rows: postDrainRequests } = await ownerPool().query(
      `SELECT source_kind, source_kinds, source_ref, source_refs, status, run_id,
              last_error_code, last_error
         FROM classification_request
        WHERE legal_entity_id = $1 AND period = $2`,
      [world.legalEntityId, world.currentPeriod],
    )
    expect(runs, JSON.stringify(postDrainRequests)).toHaveLength(1)

    const run = runs[0]!
    expect(
      run.scope_kind,
      'the queued run is scoped to the affected department-month',
    ).toBe('department')
    expect(run.scope_ref).toBe(world.departmentId)
    expect(run.period, 'the run must cover the activation month (effective_from = today)').toBe(
      world.currentPeriod,
    )
    expect(
      run.trigger_kind,
      'trigger_kind must be rule_activation (gate §3 item 8)',
    ).toBe('rule_activation')
    expect(run.triggered_by, 'triggered_by must be the activator').toBe(world.activatorId)
    expect(
      run.status,
      `the run must be '${RUN_STATUS_COMPLETE}' (0402:145-146 — the CHECK is running|complete|failed)`,
    ).toBe(RUN_STATUS_COMPLETE)
    const classifiedWithActivatedSet = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM day_classification
        WHERE employment_contract_id = ANY($1::text[])
          AND to_char(entry_date, 'YYYY-MM') = $2 AND rule_set_id = $3`,
      [world.contractIds, world.currentPeriod, world.setId],
    )
    expect(
      classifiedWithActivatedSet.rows[0]?.count,
      'each record resolves the activated set for its own entry_date',
    ).toBe(world.currentRecordCount)
    expect(
      run.record_count,
      'record_count must be that period’s records in the entity',
    ).toBe(world.currentRecordCount)

    expect(
      (await runsFor(world.setId)).filter((candidate) => candidate.period === world.earlierPeriod),
      `a period before effective_from must not be run (${world.earlierPeriod})`,
    ).toHaveLength(0)

    const earlierDays = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification
        WHERE to_char(entry_date, 'YYYY-MM') = $1`,
      [world.earlierPeriod],
    )
    expect(
      earlierDays.rows[0]?.n,
      'records before the activation month must not be classified',
    ).toBe('0')
  })

  it('counts proposed and closed scopes as skipped and queues only the live scope', async () => {
    const world = await seedActivationWorld({ setId: fixtureId('SETF12B', 5), version: 8 })
    const period = world.currentPeriod
    const todayDate = today()

    const proposedOrg = await seedOrgFixture({ n: 21 })
    const proposedLookups = await seedLookupsFixture({
      commercialContractId: proposedOrg.commercialContractId,
    })
    const proposedPerson = await seedPersonFixture({ n: 21, nameAr: 'فترة مقترحة' })
    const proposedContract = await seedContractFixture({
      n: 21,
      personId: proposedPerson.id,
      siteId: proposedOrg.siteId,
      departmentId: proposedOrg.openDepartmentId,
      jobTitleId: proposedLookups.jobTitleIds[0],
      gradeId: proposedLookups.gradeIds[0],
      effectiveFrom: '2025-01-01',
    })
    await seedAttendanceRecordFixture({
      employmentContractId: proposedContract.id,
      departmentId: proposedOrg.openDepartmentId,
      entryDate: todayDate,
      payableSeconds: 8 * HOUR,
    })
    await seedAccountingPeriodFixture({
      departmentId: proposedOrg.openDepartmentId,
      yearMonth: period,
      status: 'proposed',
    })

    const closedOrg = await seedOrgFixture({ n: 22 })
    const closedLookups = await seedLookupsFixture({
      commercialContractId: closedOrg.commercialContractId,
    })
    const closedPerson = await seedPersonFixture({ n: 22, nameAr: 'فترة مغلقة' })
    const closedContract = await seedContractFixture({
      n: 22,
      personId: closedPerson.id,
      siteId: closedOrg.siteId,
      departmentId: closedOrg.openDepartmentId,
      jobTitleId: closedLookups.jobTitleIds[0],
      gradeId: closedLookups.gradeIds[0],
      effectiveFrom: '2025-01-01',
    })
    await seedAttendanceRecordFixture({
      employmentContractId: closedContract.id,
      departmentId: closedOrg.openDepartmentId,
      entryDate: todayDate,
      payableSeconds: 8 * HOUR,
    })
    await seedAccountingPeriodFixture({
      departmentId: closedOrg.openDepartmentId,
      yearMonth: period,
      status: 'closed',
    })

    const activated = await createActivationService().activate(
      world.setId,
      world.activatorId,
      REASON,
    )
    expect(activated.status).toBe('active')
    expect(activated.reprocessing).toMatchObject({
      departmentMonthsQueued: 1,
      proposedPeriodsSkipped: 1,
      closedPeriodsSkipped: 1,
    })
    expect(activated.queuedClassificationScopes).toEqual([
      expect.objectContaining({
        scopeKind: 'department',
        scopeRef: world.departmentId,
        period,
      }),
    ])

    const { rows: requests } = await ownerPool().query<{
      scope_ref: string
      source_kind: string
      period: string
    }>(
      `SELECT scope_ref, source_kind, period::text AS period
         FROM classification_request
        WHERE legal_entity_id = $1 AND period = $2`,
      [world.legalEntityId, period],
    )
    expect(requests).toEqual([
      expect.objectContaining({ scope_ref: world.departmentId, source_kind: 'rule_activation' }),
    ])
  })

  it('counts changed vs unchanged honestly: a fork re-derives every record against its own rule ids and appends one trace each', async () => {
    const world = await seedActivationWorld({ setId: fixtureId('SETF12B', 2), version: 5 })

    await createActivationService().activate(world.setId, world.activatorId, REASON)
    await drainClassificationRequests()

    const firstRuns = await runsFor(world.setId)
    expect(firstRuns, 'the first activation must open a run').toHaveLength(1)
    const first = firstRuns[0]!
    expect(first.record_count).toBe(world.currentRecordCount)
    expect(
      first.changed_count,
      'a first classification of records with no day_classification changes them all',
    ).toBe(world.currentRecordCount)
    expect(first.unchanged_count).toBe(0)

    const tracesAfterFirst = await traceCount()

    // A fork mints NEW rule ids, and spec §2.9 puts the resolved rule ids in `input_hash`
    // (input-hash.ts includes `ruleSetId` and the seven winning ids): the byte-faithful copy
    // is therefore a CHANGE for every record, each of which appends exactly one new
    // `resolution_trace` (the old one retained, append-only). This is the spec's answer, not
    // a short-circuit: the fork is a different set resolving different rule rows.
    const forked = await createRuleSetService().fork(world.setId, FORKER)
    const forkedHash = forked.versionHash ?? ''
    expect(forkedHash.length, 'the fork must carry its content hash').toBeGreaterThan(0)
    await seedDryRunReport({ ruleSetId: forked.id, versionHash: forkedHash, nonce: 55 })
    await seedCleanCompletenessReport({ ruleSetId: forked.id, versionHash: forkedHash, nonce: 55 })

    await createActivationService().activate(forked.id, world.activatorId, REASON)
    await drainClassificationRequests()

    const secondRuns = await runsFor(forked.id)
    expect(secondRuns, 'the second activation must open its own run').toHaveLength(1)
    const second = secondRuns[0]!
    expect(second.record_count).toBe(world.currentRecordCount)
    expect(
      second.changed_count,
      'a fork resolves its own new rule ids, so every record’s input_hash changes (spec §2.9)',
    ).toBe(world.currentRecordCount)
    expect(second.unchanged_count).toBe(0)
    expect(
      await traceCount(),
      'each changed record appends exactly one new resolution_trace (old rows retained)',
    ).toBe(tracesAfterFirst + world.currentRecordCount)
  })

  it('reports queued scopes in the activation result and audit, then publishes run events after the drain', async () => {
    const world = await seedActivationWorld({ setId: fixtureId('SETF12B', 3), version: 6 })

    // Subscribe to the REAL in-process bus BEFORE activating (a hot event must not be
    // missed); collect synchronously, exactly as `api-run.spec.ts` observes it.
    const stream = app.nest.get(EventsController).stream()
    const received: Array<Record<string, unknown>> = []
    const subscription = stream.subscribe({
      next: (message) => {
        const data: unknown = message.data
        if (data !== null && typeof data === 'object') received.push(data as Record<string, unknown>)
      },
    })

    const { agent } = await app.asStaff()
    let response: { status: number; text: string; body: unknown }
    try {
      response = await agent
        .post(`/api/rule-sets/${world.setId}/activate`)
        .set('Idempotency-Key', 'p4-fix12b-activation-http')
        .send({ reason: REASON })
      await drainClassificationRequests()
    } finally {
      subscription.unsubscribe()
    }

    expect(
      response.status,
      `the activation route must answer 2xx with the RuleSetRow — got ${response.status} ${response.text}`,
    ).toBe(201)
    const body = response.body as RuleSetRow
    expect(
      Object.keys(body).toSorted(),
      'the HTTP activation response must stay the RuleSetRow shape it returns today',
    ).toEqual([...RULE_SET_ROW_KEYS].toSorted())
    expect(body.status).toBe('active')

    const runs = await runsFor(world.setId)

    const audited = await activationAudit(world.setId)
    expect(audited, 'the activation audit_event is missing').toBeDefined()
    const listed = audited?.['queued_classification_scopes']
    expect(
      Array.isArray(listed),
      'audit_event.after.queued_classification_scopes must identify durable background work',
    ).toBe(true)
    expect(body.queuedClassificationScopes).toHaveLength(1)

    expect(
      runs,
      'the HTTP activation must open the whole-population run',
    ).toHaveLength(1)
    const runId = runs[0]!.id
    expect((listed as Array<{ scopeRef: string; period: string }>)[0]).toMatchObject({
      scopeRef: world.departmentId,
      period: world.currentPeriod,
    })

    const started = received.filter((event) => event['type'] === 'classification.run.started')
    const completed = received.filter((event) => event['type'] === 'classification.run.completed')
    expect(
      started,
      'no classification.run.started event was published per run on the in-process bus (spec §4)',
    ).toHaveLength(runs.length)
    expect(
      completed,
      'no classification.run.completed event was published per run on the in-process bus (spec §4)',
    ).toHaveLength(runs.length)
    expect(
      JSON.stringify(completed),
      'the completed event must name the run it reports',
    ).toContain(runId)
  })

  it('completes the activation when a subject halts: the halt lands in the run, not in the refusal', async () => {
    const world = await seedActivationWorld({
      setId: fixtureId('SETF12B', 4),
      version: 7,
      withTie: true,
    })

    const activated = await createActivationService().activate(
      world.setId,
      world.activatorId,
      REASON,
    )
    expect(
      activated.status,
      'a subject halt must not fail the activation — the set stays active (spec §2.9)',
    ).toBe('active')

    await drainClassificationRequests()

    const runs = await runsFor(world.setId)
    expect(runs, 'the whole-population run must be opened').toHaveLength(1)
    const run = runs[0]!
    expect(
      run.status,
      'a halt halts the subject, never the run (spec §2.9)',
    ).toBe(RUN_STATUS_COMPLETE)
    expect(run.record_count).toBe(world.currentRecordCount)
    expect(run.halted_count, 'the halted subject is counted on the run').toBe(1)

    const halted = run.halts.find((halt) => String(halt['subject']) === world.tiedPersonId)
    expect(halted, 'the tied subject is the halted one').toBeDefined()
    expect(((halted?.['rules'] as string[] | undefined) ?? []).toSorted()).toEqual(
      [TIE_OT_A, TIE_OT_B].toSorted(),
    )

    const safeDays = await ownerPool().query<{ n: string }>(
      'SELECT count(*)::text AS n FROM day_classification WHERE employment_contract_id = $1',
      [world.safeContractId],
    )
    expect(safeDays.rows[0]?.n, 'the unaffected subject is still classified').toBe('1')

    const audited = await activationAudit(world.setId)
    expect(
      audited,
      'the activation audit_event is still written when a subject halts',
    ).toBeDefined()
    expect(audited?.['status']).toBe('active')
  })
})
