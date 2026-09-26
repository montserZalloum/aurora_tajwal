import { DOMAIN_ERROR_CODES, DomainError, SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createActivationService,
  createCompletenessChecker,
  createRuleSetService,
} from '../../../src/kernel/rules/index.js'
import { createContractCohortSource } from '../../../src/kernel/identity/index.js'
import {
  activateSeededRuleSet,
  attachCompletenessReport,
  attachDryRunReport,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  seedUser,
  target,
} from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate — the activation guardrails (gate.md §2 row
 * `api/test/gates/p0/activation-guardrails.spec.ts`; spec §2.5, PRD §4.4
 * guardrails 2 and 3, PRD §7.3). Green when P0-T13 lands.
 *
 * Activation is the moment a rule set stops being a document and becomes money.
 * Everything before it is reversible; nothing after it is, because a payroll run
 * snapshots the set it resolved against. So the guardrails are not process hygiene,
 * they are the last chance to catch a mistake:
 *
 *   - a set nobody dry-ran is a set nobody has seen the cost of;
 *   - a report computed before the last edit describes different rules, which is
 *     worse than no report at all — it looks like diligence;
 *   - the person who wrote the rules is the worst-placed person to check them, and
 *     PRD §7.3 separates rule authoring from rule activation for exactly that
 *     reason. But a one-person install must still be able to run its own payroll:
 *     a segregation rule that locks the only administrator out gets solved by
 *     sharing a password, which is worse than not having the rule.
 *
 * And the switch-over itself is one transaction or nothing. Two active system sets
 * at once, or an old set superseded by a new one that never went live, would leave
 * `activeFor(date)` answering a question with two answers or none — both of which
 * surface as a halted payroll run a month later, in a month that is already open.
 */

const PERIOD = '2026-05'
const LEGAL_ENTITY = 'TAJWAL'
const REASON = 'اعتماد نسخة القواعد بعد التشغيل التجريبي'

const AUTHOR = fixtureId('USERAUTHOR', 1)
const ACTIVATOR = fixtureId('USERACTIVATOR', 2)
const PORTAL_USER = fixtureId('USERPORTAL', 3)

type Draft = { id: string; hash: string }

/** The author, who is always present. */
async function seedAuthorAccount(): Promise<void> {
  await seedUser({ id: AUTHOR, login: 'rules-author', realm: 'staff' })
}

/** The second staff account segregation of duties needs in order to bite. */
async function seedTwoStaffAccounts(): Promise<void> {
  await seedAuthorAccount()
  await seedUser({ id: ACTIVATOR, login: 'payroll-manager', realm: 'staff' })
}

/**
 * A completed dry run, as `dry_run()` leaves it: the report row plus the pointer on
 * the set. Hand-rolled because no fixture builder covers a report on its own —
 * `activateSeededRuleSet` writes one, but only as part of activating.
 */
async function seedDryRunReport(options: {
  id: string
  ruleSetId: string
  versionHash: string
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status)
     VALUES ($1, $2, $3, $4, $5, 'complete')`,
    [options.id, options.ruleSetId, options.versionHash, PERIOD, ACTIVATOR],
  )
  await ownerPool().query('UPDATE rule_set SET dry_run_report_id = $2 WHERE id = $1', [
    options.ruleSetId,
    options.id,
  ])
}

/** A completeness report with no errors — the other half of guardrail 3. */
async function seedCleanCompletenessReport(options: {
  id: string
  ruleSetId: string
  versionHash: string
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO completeness_report
       (id, rule_set_id, version_hash, ran_by, cohort_count, error_count, warning_count, rows)
     VALUES ($1, $2, $3, $4, 12, 0, 0, '[]'::jsonb)`,
    [options.id, options.ruleSetId, options.versionHash, AUTHOR],
  )
  await ownerPool().query('UPDATE rule_set SET completeness_report_id = $2 WHERE id = $1', [
    options.ruleSetId,
    options.id,
  ])
}

/** A draft carrying one rule, authored by `createdBy`. Reports are added separately. */
async function seedDraft(options: {
  version: number
  createdBy: string
  hash?: string
}): Promise<Draft> {
  const templates = await seedTemplates()
  const payModel = templates.get('pay_model')!
  const id = fixtureId('SETDRAFT', options.version)
  const hash = options.hash ?? `hash-v${options.version}`

  await seedDraftRuleSet({
    id,
    name: `system v${options.version}`,
    version: options.version,
    versionHash: hash,
    createdBy: options.createdBy,
    rules: [
      {
        id: fixtureId('RULEPAY', options.version),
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

/** A draft with both reports computed for its current hash: everything activate() asks for. */
async function seedDraftReadyToActivate(options: {
  version: number
  createdBy: string
}): Promise<Draft> {
  const draft = await seedDraft(options)
  await seedDryRunReport({
    id: fixtureId('DRYRUNREADY', options.version),
    ruleSetId: draft.id,
    versionHash: draft.hash,
  })
  await seedCleanCompletenessReport({
    id: fixtureId('COMPREADY', options.version),
    ruleSetId: draft.id,
    versionHash: draft.hash,
  })
  return draft
}

/** The set that is already live, so a successful activation has something to supersede. */
async function seedActivePredecessor(): Promise<string> {
  const previous = await seedDraft({ version: 1, createdBy: AUTHOR, hash: 'hash-v1' })
  await activateSeededRuleSet(previous.id, {
    by: ACTIVATOR,
    effectiveFrom: '2026-01-01',
    versionHash: previous.hash,
  })
  return previous.id
}

type RuleSetState = {
  status: string
  superseded_by: string | null
  activated_by: string | null
  is_dated: boolean
  has_dry_run: boolean
}

/**
 * Booleans rather than the dates themselves: `effective_from` and `activated_at`
 * come back from node-pg as Date objects, and this spec cares whether they are set,
 * not what they say.
 */
async function stateOf(ruleSetId: string): Promise<RuleSetState> {
  const { rows } = await ownerPool().query<RuleSetState>(
    `SELECT status, superseded_by, activated_by,
            effective_from IS NOT NULL AS is_dated,
            dry_run_report_id IS NOT NULL AS has_dry_run
       FROM rule_set WHERE id = $1`,
    [ruleSetId],
  )
  const state = rows[0]
  if (!state) throw new Error(`rule set ${ruleSetId} is missing`)
  return state
}

async function activeSystemSetCount(): Promise<string> {
  const { rows } = await ownerPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM rule_set WHERE status = 'active' AND kind = 'system'`,
  )
  return rows[0]?.n ?? '0'
}

/**
 * Attempts the violation and insists it was impossible. A guardrail test that only
 * checks "no error was thrown when it should have been fine" is half a test; this
 * one fails loudly when the activation is allowed through.
 */
async function refused(attempt: () => Promise<unknown>): Promise<DomainError> {
  let allowed: unknown
  try {
    allowed = await attempt()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error(
    `the activation was allowed (it returned ${JSON.stringify(allowed)}); it must be refused`,
  )
}

describe('phase-0 gate · activation guardrails', () => {
  it('refuses a set nobody has dry-run', async () => {
    // Completeness is clean and current, so the only thing missing is the one thing
    // under test: no report of what this set would pay.
    await seedTwoStaffAccounts()
    const draft = await seedDraft({ version: 2, createdBy: AUTHOR })
    await seedCleanCompletenessReport({
      id: fixtureId('COMPNODRYRUN', 2),
      ruleSetId: draft.id,
      versionHash: draft.hash,
    })

    const service = createActivationService()
    const error = await refused(() => service.activate(draft.id, ACTIVATOR, REASON))

    expect(error.code).toBe(DOMAIN_ERROR_CODES.DryRunRequired)
    expect(error.status).toBe(409)
    expect((await stateOf(draft.id)).status, 'the draft stayed a draft').toBe('draft')
  })

  it('refuses a dry-run report computed before the last edit', async () => {
    // The realistic version of this: run the dry run, notice something, change a
    // parameter, re-run the completeness check, then activate. The version hash
    // moved, so the dry run describes a set of rules that no longer exists. A report
    // bound to a different hash is not a weaker report — it is a report about
    // something else, and it is more dangerous than none because it looks like care
    // was taken.
    await seedTwoStaffAccounts()
    const draft = await seedDraft({ version: 2, createdBy: AUTHOR, hash: 'hash-before-the-edit' })
    await seedDryRunReport({
      id: fixtureId('DRYRUNSTALE', 2),
      ruleSetId: draft.id,
      versionHash: 'hash-before-the-edit',
    })
    await ownerPool().query('UPDATE rule_set SET version_hash = $2 WHERE id = $1', [
      draft.id,
      'hash-after-the-edit',
    ])
    await seedCleanCompletenessReport({
      id: fixtureId('COMPAFTEREDIT', 2),
      ruleSetId: draft.id,
      versionHash: 'hash-after-the-edit',
    })

    const service = createActivationService()
    const error = await refused(() => service.activate(draft.id, ACTIVATOR, REASON))

    expect(error.code).toBe(DOMAIN_ERROR_CODES.DryRunRequired)
    expect(error.status).toBe(409)
    expect((await stateOf(draft.id)).status).toBe('draft')
  })

  it('refuses an activation by the author while a second staff account exists', async () => {
    await seedTwoStaffAccounts()
    const draft = await seedDraftReadyToActivate({ version: 2, createdBy: AUTHOR })

    const service = createActivationService()
    const error = await refused(() => service.activate(draft.id, AUTHOR, REASON))

    expect(error.code).toBe(DOMAIN_ERROR_CODES.AuthorActivatorSame)
    expect(error.status).toBe(409)

    const state = await stateOf(draft.id)
    expect(state.status).toBe('draft')
    expect(state.activated_by).toBeNull()
  })

  it('lets a single-user install activate its own draft', async () => {
    // Segregation of duties describes a second pair of eyes, and a portal login for
    // a client is not one — the count is over staff accounts (spec §2.5), so an
    // external identity must not make the only administrator unable to work.
    await seedAuthorAccount()
    await seedUser({ id: PORTAL_USER, login: 'client-portal', realm: 'external' })

    const draft = await seedDraftReadyToActivate({ version: 2, createdBy: AUTHOR })

    const service = createActivationService()
    const activated = await service.activate(draft.id, AUTHOR, REASON)

    expect(activated.status).toBe('active')
    const state = await stateOf(draft.id)
    expect(state.status).toBe('active')
    expect(state.activated_by).toBe(AUTHOR)
    expect(state.is_dated, 'an active set is effective-dated').toBe(true)
  })

  it('supersedes the previously active set and leaves exactly one live', async () => {
    await seedTwoStaffAccounts()
    const previousId = await seedActivePredecessor()
    const draft = await seedDraftReadyToActivate({ version: 2, createdBy: AUTHOR })

    const service = createActivationService()
    const activated = await service.activate(draft.id, ACTIVATOR, REASON)
    expect(activated.status).toBe('active')

    const successor = await stateOf(draft.id)
    expect(successor.status).toBe('active')
    expect(successor.activated_by).toBe(ACTIVATOR)
    expect(successor.is_dated).toBe(true)
    expect(successor.has_dry_run, 'guardrail 3 is also a CHECK constraint').toBe(true)

    const previous = await stateOf(previousId)
    expect(previous.status).toBe('superseded')
    expect(previous.superseded_by, 'the chain names its successor, not just its end').toBe(draft.id)

    // Both halves landed, and only one set answers "which rules apply today".
    expect(await activeSystemSetCount()).toBe('1')
  })

  it('leaves both sets exactly as they were when the activation is refused', async () => {
    // The other half of "one transaction". Segregation of duties is the last check
    // activation makes, so a refusal here is as close to part-way as this spec can
    // get without reaching inside the service: if the supersede and the activate are
    // not in one transaction, the live set is already superseded by a set that never
    // went live, and there is now no active rule set at all.
    await seedTwoStaffAccounts()
    const previousId = await seedActivePredecessor()
    const draft = await seedDraftReadyToActivate({ version: 2, createdBy: AUTHOR })

    const service = createActivationService()
    await refused(() => service.activate(draft.id, AUTHOR, REASON))

    const previous = await stateOf(previousId)
    expect(previous.status, 'the live set is still live').toBe('active')
    expect(previous.superseded_by).toBeNull()

    const successor = await stateOf(draft.id)
    expect(successor.status).toBe('draft')
    expect(successor.activated_by).toBeNull()
    expect(successor.is_dated, 'a refused draft was never dated').toBe(false)

    expect(await activeSystemSetCount()).toBe('1')
  })
})

/**
 * RE-009 (26 Sep QA run) — guardrail 3b compared a warning ROW count
 * (`completeness_report.warning_count`) to a warning CODE count
 * (`acknowledged_warnings.length`, deduplicated by `checker.ts`'s `acknowledge()`).
 * Every existing warning/acknowledge test in this suite (`completeness-
 * denominator.spec.ts`, `d6-premium-denominator-inversion.spec.ts`,
 * `site-profile-apply.spec.ts`) happens to seed exactly ONE row per code, so the two
 * counts always coincided and the mismatch never showed. This QA run's cohort
 * produced 95 rows sharing one code (`missing_price_list_item`) — `95 > 1` never
 * stops being true, so activation was unconditionally unreachable. The fix compares
 * CODES to CODES: every distinct warning code on the report must be in
 * `acknowledged_warnings`, however many rows carry it.
 */
const WARNING_CODE = 'missing_price_list_item'
const OTHER_WARNING_CODE = 'premium_below_basic'

function warningRow(code: string, n: number) {
  return {
    severity: 'warning' as const,
    code,
    kind: null,
    cohort: { job_title: fixtureId(`JT${code.slice(0, 4)}`, n) },
    rules: [],
    message_ar: 'تحذير اختبار — عدة صفوف بنفس الرمز',
    fix_link: '/admin/rule-editor',
  }
}

function completenessChecker() {
  return createCompletenessChecker({ cohorts: createContractCohortSource() })
}

/**
 * `attachCompletenessReport` (fixtures/p0) inserts the row but — unlike
 * `seedCleanCompletenessReport` above — does not point `rule_set.completeness_report_id`
 * at it; `activate()` reads that pointer, not the newest row for the set.
 */
async function attachAndPointCompletenessReport(
  ruleSetId: string,
  options: { versionHash: string; errorCount: number; rows: unknown[] },
): Promise<string> {
  const id = await attachCompletenessReport(ruleSetId, options)
  await ownerPool().query('UPDATE rule_set SET completeness_report_id = $2 WHERE id = $1', [
    ruleSetId,
    id,
  ])
  return id
}

describe('phase-0 gate · a warning code is acknowledged once, however many rows carry it (RE-009)', () => {
  it('acknowledge-then-activate passes when many rows share one code', async () => {
    await seedTwoStaffAccounts()
    const draft = await seedDraft({ version: 4, createdBy: AUTHOR })
    await seedDryRunReport({
      id: fixtureId('DRYRUNMANYWARN', 4),
      ruleSetId: draft.id,
      versionHash: draft.hash,
    })
    // Three rows, one code — the exact shape of the QA run's 95-row report, scaled
    // down to what the assertion needs.
    const rows = [warningRow(WARNING_CODE, 1), warningRow(WARNING_CODE, 2), warningRow(WARNING_CODE, 3)]
    const reportId = await attachAndPointCompletenessReport(draft.id, {
      versionHash: draft.hash,
      errorCount: 0,
      rows,
    })

    const service = createActivationService()
    const blocked = await refused(() => service.activate(draft.id, ACTIVATOR, REASON))
    expect(blocked.code).toBe(DOMAIN_ERROR_CODES.WarningsUnacknowledged)
    expect(blocked.status).toBe(409)
    expect((blocked.details as { unacknowledgedCodes?: string[] }).unacknowledgedCodes).toEqual([
      WARNING_CODE,
    ])

    // ONE code accepted — never one acknowledgement per row.
    await completenessChecker().acknowledge(reportId, [WARNING_CODE], ACTIVATOR)

    const activated = await service.activate(draft.id, ACTIVATOR, REASON)
    expect(activated.status).toBe('active')
    expect((await stateOf(draft.id)).status).toBe('active')
  })

  it('a second, unacknowledged code still 409s WarningsUnacknowledged', async () => {
    await seedTwoStaffAccounts()
    const draft = await seedDraft({ version: 5, createdBy: AUTHOR })
    await seedDryRunReport({
      id: fixtureId('DRYRUNTWOCODE', 5),
      ruleSetId: draft.id,
      versionHash: draft.hash,
    })
    const rows = [
      warningRow(WARNING_CODE, 1),
      warningRow(WARNING_CODE, 2),
      warningRow(OTHER_WARNING_CODE, 1),
    ]
    const reportId = await attachAndPointCompletenessReport(draft.id, {
      versionHash: draft.hash,
      errorCount: 0,
      rows,
    })

    // Accept the multi-row code in full; the second code is untouched.
    await completenessChecker().acknowledge(reportId, [WARNING_CODE], ACTIVATOR)

    const service = createActivationService()
    const error = await refused(() => service.activate(draft.id, ACTIVATOR, REASON))
    expect(error.code).toBe(DOMAIN_ERROR_CODES.WarningsUnacknowledged)
    expect(error.status).toBe(409)
    expect((error.details as { unacknowledgedCodes?: string[] }).unacknowledgedCodes).toEqual([
      OTHER_WARNING_CODE,
    ])
    expect((await stateOf(draft.id)).status, 'a missing code must still block').toBe('draft')
  })

  it('an error still blocks activation even once every warning code is acknowledged', async () => {
    await seedTwoStaffAccounts()
    const draft = await seedDraft({ version: 6, createdBy: AUTHOR })
    await seedDryRunReport({
      id: fixtureId('DRYRUNERRWARN', 6),
      ruleSetId: draft.id,
      versionHash: draft.hash,
    })
    const rows = [
      warningRow(WARNING_CODE, 1),
      warningRow(WARNING_CODE, 2),
      { severity: 'error' as const, code: 'denominator_inversion', kind: null, cohort: {}, rules: [], message_ar: 'خطأ اختبار', fix_link: '/admin/rule-editor' },
    ]
    const reportId = await attachAndPointCompletenessReport(draft.id, {
      versionHash: draft.hash,
      errorCount: 1,
      rows,
    })
    await completenessChecker().acknowledge(reportId, [WARNING_CODE], ACTIVATOR)

    const service = createActivationService()
    const error = await refused(() => service.activate(draft.id, ACTIVATOR, REASON))
    // CompletenessErrors, not WarningsUnacknowledged — no amount of acknowledging a
    // warning is allowed to reach an error, and the error check runs first.
    expect(error.code).toBe(DOMAIN_ERROR_CODES.CompletenessErrors)
    expect(error.status).toBe(409)
    expect((await stateOf(draft.id)).status).toBe('draft')
  })
})

describe('phase-0 gate · the stale-report guard fires from a REAL edit', () => {
  /**
   * The guardrail that nearly was not one.
   *
   * Activation compares a report's version_hash against the set's. That comparison
   * is only a guard if an ordinary edit MOVES the set's hash — and for a while it
   * did not: fork() stored a hash and saveRule() left it alone, so the check could
   * only ever fail when a test rewrote the column by hand. You could dry-run a
   * draft, change a pay model through the real service, and activate on the report
   * that described the old one. The guard was there, it was green, and it was dead.
   *
   * So this case deliberately avoids raw SQL: it edits through saveRule(), which is
   * what the rule editor calls, and asserts the refusal comes out the other end.
   */
  it('refuses activation after a rule is changed through saveRule()', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const ruleId = fixtureId('RULESTALEEDIT', 1)

    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETSTALEEDIT', 1),
      name: 'edited after its dry run',
      rules: [
        {
          id: ruleId,
          kind: 'pay_model',
          targeting: target('legal_entity', 'eq', 'TAJWAL'),
          scopeLevel: SCOPE_LEVELS.system,
          priority: 0,
          templateId: payModel.id,
          parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
        },
      ],
    })

    const rules = createRuleSetService()
    // Bind both reports to the hash the set has RIGHT NOW, so nothing is stale yet.
    const hashBeforeTheEdit = await rules.versionHash(setId)
    await attachDryRunReport(setId, { versionHash: hashBeforeTheEdit })
    await attachCompletenessReport(setId, { versionHash: hashBeforeTheEdit, errorCount: 0 })

    // The edit a payroll manager would actually make: a different salary.
    await rules.saveRule(setId, {
      id: ruleId,
      kind: 'pay_model',
      targeting: target('legal_entity', 'eq', 'TAJWAL'),
      priority: 0,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: payModel.id,
      parameters: { enabled: true, salary: '900.0000', denominator_hours_per_day: 8 },
    })

    const hashAfterTheEdit = await rules.versionHash(setId)
    expect(hashAfterTheEdit, 'an edit must change the set hash').not.toBe(hashBeforeTheEdit)

    const { rows } = await ownerPool().query<{ version_hash: string }>(
      'SELECT version_hash FROM rule_set WHERE id = $1',
      [setId],
    )
    expect(
      rows[0]?.version_hash,
      'and it must change the STORED hash, which is what activation compares against',
    ).toBe(hashAfterTheEdit)

    await expect(
      createActivationService().activate(setId, 'someone-else', 'ship it'),
      'the reports now describe a set that no longer exists',
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.DryRunRequired })
  })
})
