import { PAY_MODEL_TEMPLATE_SCHEMAS, RULE_KINDS, type RuleKind, type Targeting } from '@tajwal/contracts'
import { appPool } from '../../src/platform/db/pool.js'
import { createAuditWriter } from '../../src/kernel/audit/index.js'
import { withTransaction } from '../../src/platform/db/tx.js'
import {
  createActivationService,
  createCompletenessChecker,
  createDryRunner,
  createMonthlyEvaluator,
  createRuleSetService,
  createSeedCohortSource,
} from '../../src/kernel/rules/index.js'
// PD-362: the seed runs OUTSIDE Nest, so it registers the payroll dry-run evaluator
// itself — through the same exported function `PayrollRunModule` calls at boot. The
// direction is seed → money (allowed); money → seed is not.
import { registerPayrollDryRunEvaluator } from '../../src/money/payroll/index.js'
import { seedId } from './ids.js'
import { payModelTemplateId, templateId } from './templates.js'
import { buildRuleParameters } from './rule-parameters.js'

/**
 * The system rule set v1, ACTIVE (spec §6 item 9, INV-15).
 *
 * Built as a draft, given a real completeness report and a real dry-run report,
 * then activated — the SAME path `POST /rule-sets/{id}/activate` takes, because
 * INV-15's freeze trigger applies to the seed exactly as it applies to the API and
 * working around it is not on the table. That is also what makes this idempotent
 * for free: once the set is `active`, the trigger refuses any further write to it
 * or its rules, so a second `pnpm db:seed` must — and does — stop before touching
 * either. Everything below only runs while the set is still a draft.
 *
 * Targeting: `{ legal_entity eq TAJWAL }`, `scope_level = 0` (system) — matches
 * every cohort `createSeedCohortSource()` enumerates, because v1 is the floor every
 * later rule inherits from (`seed-idempotent.spec.ts`: "every rule in it is
 * system-scope").
 */

const SYSTEM_RULE_SET_ID = seedId('rule_set', 'system-v1')
/** The P0 fixtures and the golden case's period (spec §2.6); as good a canonical
 *  choice for the seed's own completeness/dry-run reports as any other. */
const PERIOD = '2026-05'
const SYSTEM_TARGETING: Targeting = { all: [{ attr: 'legal_entity', op: 'eq', value: 'TAJWAL' }] }
/**
 * The date the DEV system rule set is effective FROM.
 *
 * `createActivationService().activate()` stamps `effective_from = today()` (activation.service.ts),
 * which is right for the API and wrong for the seed: the dev database is seeded in September
 * 2026 while the demo — and the phase-4 gate's manual checklist — runs May and July 2026, so a
 * set effective only from the seed day resolves NO rules for either month and
 * `POST /classification/run` returns 500. The 15 Sep 2026 gate review recorded exactly this
 * (`docs/handoffs/2026-09-15-p4-t14-gate.md`, repair scope 1). The corpus year starts 1 January
 * 2026 (`p1/witness-persons.ts`'s `CORPUS_YEAR_START`), so that is the honest historical
 * effective date: it covers every month the seeded source data lives in, including May and July.
 *
 * `effective_from` is a LIFECYCLE column and `rule_set_is_frozen()` (0006) deliberately permits
 * moving it on an active set — the freeze covers identity, not the window — so the seeded set is
 * still built, checked, dry-run and ACTIVATED through the real service (actor `system`, its own
 * timestamp), and only the window it declares is normalised afterwards. It is NOT inserted
 * active, and no trigger is disabled.
 */
const SYSTEM_EFFECTIVE_FROM = '2026-01-01'

async function ruleSetStatus(id: string): Promise<string | undefined> {
  const { rows } = await appPool().query<{ status: string }>('SELECT status FROM rule_set WHERE id = $1', [id])
  return rows[0]?.status
}

async function insertDraftIfAbsent(): Promise<void> {
  await appPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ($1, default_legal_entity_id(), 'Tajwal — system rule set v1', 'system', 'draft', 1, 'seed')
     ON CONFLICT (id) DO NOTHING`,
    [SYSTEM_RULE_SET_ID],
  )
}

/**
 * PD-384 (phase 5, P5-T05 review). The pay model is the RESOLVED RULE's template code, never
 * a mapping from the attendance type inside the run. The generic `monthly` rule (priority 0)
 * is the floor; three system-scope rules at priority 1 target the other attendance types, so
 * a شفتات contract resolves `shifts`, a يوميات one `daily_wage` and a مقطوع one `lump_sum`
 * (spec §2.3's table; phase 4's D7 «type semantics are configuration, not code»). Their
 * parameters are the codes' schema defaults; a site profile overrides them where the corpus
 * says so (spec §6.5). `all_or_prorate` and `flat_cycle` are site/cycle rules, not system ones.
 */
const PAY_MODEL_BY_ATTENDANCE_TYPE: ReadonlyArray<{ attendanceType: string; code: 'shifts' | 'daily_wage' | 'lump_sum' }> = [
  { attendanceType: 'شفتات', code: 'shifts' },
  { attendanceType: 'يوميات', code: 'daily_wage' },
  { attendanceType: 'مقطوع', code: 'lump_sum' },
]

async function authorRules(): Promise<void> {
  const ruleSetService = createRuleSetService()
  for (const kind of RULE_KINDS) {
    // A fresh seed has one system set: templateId() selects each kind's latest version and
    // buildRuleParameters() supplies its schema defaults, including all four phase-7 kinds (R-41 amended).
    const { parameters, notes } = buildRuleParameters(kind, 'system', SYSTEM_TARGETING)
    await ruleSetService.saveRule(SYSTEM_RULE_SET_ID, {
      id: seedId('rule', `system-v1:${kind}`),
      kind: kind as RuleKind,
      targeting: SYSTEM_TARGETING,
      priority: 0,
      scopeLevel: 0,
      templateId: templateId(kind),
      parameters,
      notes: notes ?? undefined,
    })
  }
  for (const { attendanceType, code } of PAY_MODEL_BY_ATTENDANCE_TYPE) {
    await ruleSetService.saveRule(SYSTEM_RULE_SET_ID, {
      id: seedId('rule', `system-v1:pay_model:${code}`),
      kind: 'pay_model',
      targeting: {
        all: [
          { attr: 'legal_entity', op: 'eq', value: 'TAJWAL' },
          { attr: 'attendance_type', op: 'eq', value: attendanceType },
        ],
      },
      priority: 1,
      scopeLevel: 0,
      templateId: payModelTemplateId(code),
      parameters: PAY_MODEL_TEMPLATE_SCHEMAS[code].parse({}) as Record<string, unknown>,
      notes: `PD-384: the ${attendanceType} cohort's pay model (${code}) — schema defaults; a site profile overrides`,
    })
  }
}

/**
 * Move the ACTIVE set's declared window back to `SYSTEM_EFFECTIVE_FROM` (open-ended).
 *
 * Idempotent and safe on an already-seeded database: it runs both after a fresh activation and
 * on the early-return path a second `pnpm db:seed` takes, so a set activated by an older seed
 * (or by an operator on the seed day) is corrected rather than left covering no seeded month.
 * `effective_to` is cleared for the same reason — "from the corpus year start, open-ended".
 *
 * The move is itself a change of record, so it is audited in the SAME transaction as the row:
 * `createActivationService().activate()` has already written `action = 'activate'` with
 * `after.effective_from = today()`, and moving the row without a matching event would leave the
 * trail claiming a window the database does not have — the phase-4 running-app gate reads audit
 * trails (`docs/phases/phase-4-classification/gate.md` §3 item 3), so the event is the honest
 * half of the correction. It is written through the real `createAuditWriter()` as
 * `action = 'update'` (in the vocabulary `0004_audit.sql` declared and `0107`/`0202` widened) by
 * actor `system` — the same reserved actor that activated the set — and its `before` is the
 * activation's own `after`, so the trail is continuous.
 *
 * It is a NO-OP when the window already reads that way: the conditional UPDATE matches no row,
 * so neither the audit event nor any other write happens, and a second `pnpm db:seed` leaves
 * exactly one normalisation event behind.
 */
async function normalizeEffectiveWindow(): Promise<void> {
  await withTransaction(async (tx) => {
    // Read the BEFORE window inside the same transaction (and lock the row): `RETURNING` on the
    // UPDATE would only yield the AFTER values the audit event already hard-codes.
    const { rows } = await tx.query<{ effective_from: string; effective_to: string | null }>(
      `SELECT effective_from, effective_to
         FROM rule_set
        WHERE id = $1 AND status = 'active'
        FOR UPDATE`,
      [SYSTEM_RULE_SET_ID],
    )
    const before = rows[0]
    if (!before) return

    const { rows: changed } = await tx.query<{ id: string }>(
      `UPDATE rule_set
          SET effective_from = $2::date, effective_to = NULL
        WHERE id = $1
          AND (effective_from IS DISTINCT FROM $2::date OR effective_to IS NOT NULL)
        RETURNING id`,
      [SYSTEM_RULE_SET_ID, SYSTEM_EFFECTIVE_FROM],
    )
    if (changed.length === 0) return

    await createAuditWriter().write({
      actorId: 'system',
      actorRole: null,
      realm: null,
      entityType: 'rule_set',
      entityId: SYSTEM_RULE_SET_ID,
      action: 'update',
      before: { effective_from: before.effective_from, effective_to: before.effective_to },
      after: { effective_from: SYSTEM_EFFECTIVE_FROM, effective_to: null },
      reason:
        "the dev seed normalises the system rule set's effective window to the corpus year start " +
        'so the seeded May/July 2026 source months resolve rules',
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: null,
    })
  })
}

export async function seedSystemRuleSet(): Promise<void> {
  // PD-362: `createMonthlyEvaluator()` reads the kernel registry, and no Nest module has
  // booted in a seed process — register the payroll evaluator before the dry run below.
  registerPayrollDryRunEvaluator()
  await insertDraftIfAbsent()
  const status = await ruleSetStatus(SYSTEM_RULE_SET_ID)
  if (status !== 'draft') {
    // INV-15 freezes every set after draft; this walk found v1 superseded on tajwal_dev,
    // so only an active set may receive the window normalization.
    if (status === 'active') await normalizeEffectiveWindow()
    return
  }

  await authorRules()

  const checker = createCompletenessChecker({ cohorts: createSeedCohortSource() })
  const completeness = await checker.check(SYSTEM_RULE_SET_ID, PERIOD, 'seed')
  if (completeness.errorCount > 0) {
    throw new Error(
      `seed: system rule set v1 fails its own completeness check with ${completeness.errorCount} ` +
        `error(s) — an active set must never be activated with errors: ` +
        JSON.stringify(completeness.rows.filter((row) => row.severity === 'error')),
    )
  }
  const warningCodes = [...new Set(completeness.rows.filter((row) => row.severity === 'warning').map((row) => row.code))]
  if (warningCodes.length > 0) {
    await checker.acknowledge(completeness.id, warningCodes, 'seed')
  }

  const dryRunner = createDryRunner({ evaluator: createMonthlyEvaluator(), cohorts: createSeedCohortSource() })
  await dryRunner.run(SYSTEM_RULE_SET_ID, PERIOD, 'seed')

  // Activated by 'system', not 'seed': PD-28's two reserved actors exist so the
  // seed can both author AND activate its own set without tripping
  // AuthorActivatorSame — activation refuses only when `by === createdBy`.
  await createActivationService().activate(SYSTEM_RULE_SET_ID, 'system', 'initial system rule set v1 (seed)')

  // Activation stamped `effective_from = today()`; normalise it to the corpus year start so
  // the seeded May/July source data resolves against this set (see SYSTEM_EFFECTIVE_FROM).
  await normalizeEffectiveWindow()
}
