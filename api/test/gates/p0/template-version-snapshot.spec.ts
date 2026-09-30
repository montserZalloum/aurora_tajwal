import { DOMAIN_ERROR_CODES, SCOPE_LEVELS, type TargetingSubject } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createResolver,
  createRuleSetService,
  createTemplateRegistry,
} from '../../../src/kernel/rules/index.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedTemplateVersion,
  seedTemplates,
  target,
  type SeededTemplate,
} from '../../fixtures/p0/index.js'
import { appRolePool, ownerPool } from '../../setup.js'
import { RuleTemplateController } from '../../../src/kernel/rules/rule-template.controller.js'

/**
 * Phase-0 exit gate, scenario 5 — "a template version change leaves an activated
 * snapshot resolving unchanged" (gate.md §1, and §2's row for this file: "register
 * pay_model.monthly v2 (adds an optional parameter); the active set still points at
 * v1 and resolves the golden case unchanged; a new draft may adopt v2; deleting v1
 * is rejected while any non-draft set references it").
 *
 * The failure this prevents is quiet and expensive. Someone adds a parameter to the
 * monthly pay model in June. In September an employee disputes their May payslip, so
 * May is recomputed — and it comes back different, because the recomputation ran the
 * June template. Nobody can then say whether the original payslip was wrong or the
 * recomputation is, and every other closed month is suddenly in question too.
 *
 * AD-2 buys reproducibility by making decision time a snapshot: an activated rule set
 * keeps pointing at the exact template ROW it was activated against, that row is never
 * mutated, and it cannot be removed while anything but a draft still points at it. All
 * three halves are asserted here, and the last one is asserted the invariant way — by
 * attempting the deletion and showing the database refuses.
 *
 * Green when P0-T08 lands (template registry, rule-set service, fork, saveRule). The
 * two resolution assertions additionally need P0-T09's resolver. The money half of
 * "the golden case" — 576.9230 — belongs to monthly-golden-576-9230.spec.ts (P0-T13);
 * what is asserted here is the input to it, which is that the snapshot resolves to
 * v1's parameter set and nothing else.
 */

const LEGAL_ENTITY = 'TAJWAL'

/** Inside the activated set's effective range, and inside the golden period (spec §2.6). */
const DATE = '2026-05-15'

/**
 * The parameter v2 adds. The name is arbitrary; what matters is that it is new, that
 * it is optional (the fixture adds it to `properties` but not to `required`), and that
 * it carries a default — because a default is exactly the kind of value that leaks
 * into a merged parameter set without anyone choosing it.
 */
const NEW_PARAMETER = 'transport_allowance'

const FOREIGN_KEY_VIOLATION = '23503'
const RESTRICT_VIOLATION = '23001'
const INSUFFICIENT_PRIVILEGE = '42501'

type World = {
  v1: SeededTemplate
  v2: SeededTemplate
  activeSetId: string
  activeRuleId: string
  /** A template no rule points at, used as the control in the deletion tests. */
  unreferencedTemplateId: string
}

/**
 * The month that has already been paid, then the template change that arrives after
 * it. Raw fixture SQL rather than the services, so this spec fails because the
 * SUBJECT is missing and not because some other P0 task has not run.
 */
async function seedPaidMonthThenRegisterV2(): Promise<World> {
  const templates = await seedTemplates()
  const v1 = templates.get('pay_model')!

  const activeSetId = fixtureId('SETSNAPSHOT', 1)
  const activeRuleId = fixtureId('RULESNAPPAY', 1)

  await seedDraftRuleSet({
    id: activeSetId,
    name: 'system v1 — the set May was paid on',
    version: 1,
    rules: [
      {
        id: activeRuleId,
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: v1.id,
        // `denominator_hours_per_day` is deliberately left out: it comes from the
        // TEMPLATE's default (8, spec §2.6). Parameters that live in the template
        // rather than in the rule are the ones a new template version can move
        // underneath a closed month, so the snapshot has to be tested with one.
        parameters: { enabled: true, salary: '600.0000' },
      },
    ],
  })
  await activateSeededRuleSet(activeSetId, { effectiveFrom: '2026-01-01' })

  // The event the whole file is about: the template gains a parameter AFTER the month
  // it governs has been paid.
  const v2 = await seedTemplateVersion(v1, 2, NEW_PARAMETER)

  return {
    v1,
    v2,
    activeSetId,
    activeRuleId,
    unreferencedTemplateId: templates.get('queue_sla')!.id,
  }
}

function subject(overrides: Partial<TargetingSubject> = {}): TargetingSubject {
  return { legal_entity: LEGAL_ENTITY, tags: [], date: DATE, ...overrides }
}

/**
 * Runs something that must be refused and hands back the refusal, so a test can say
 * WHICH refusal it got. A bare `.rejects.toThrow()` would pass on a typo just as
 * happily as on the constraint it is meant to prove.
 */
type Refusal = { code?: string; constraint?: string; detail?: string; message?: string }

async function refusal(run: () => Promise<unknown>): Promise<Refusal> {
  try {
    await run()
  } catch (error) {
    return error as Refusal
  }
  throw new Error('the statement was accepted — the rule it was meant to test is not enforced')
}

/**
 * The removal gate spec §1.2 names: "Removing a template version requires proving no
 * live snapshot resolves to it — a migration gate, checked in CI (a test that scans
 * rule.template_id of non-draft sets)". This is that scan, written once here so the
 * assertion below is the query a removal migration would have to run and pass.
 *
 * `dry_run_ready` is caught along with `active`, `superseded` and `retired`, as the
 * gate row's wording implies: a dry-run report is bound to a version hash computed
 * against particular template rows, so pulling one out from under it would leave a
 * report that authorises a set nobody checked.
 */
async function templateVersionsPinnedByNonDraftSets(): Promise<string[]> {
  const { rows } = await ownerPool().query<{ template_id: string }>(
    `SELECT DISTINCT r.template_id
       FROM rule r
       JOIN rule_set s ON s.id = r.rule_set_id
      WHERE s.status <> 'draft'
      ORDER BY 1`,
  )
  return rows.map((row) => row.template_id)
}

async function templateIdOfRule(ruleId: string): Promise<string | undefined> {
  const { rows } = await ownerPool().query<{ template_id: string }>(
    'SELECT template_id FROM rule WHERE id = $1',
    [ruleId],
  )
  return rows[0]?.template_id
}

describe('phase-0 gate · registering pay_model.monthly v2', () => {
  let world: World

  beforeEach(async () => {
    world = await seedPaidMonthThenRegisterV2()
  })

  it('adds a row rather than editing v1', async () => {
    const { rows } = await ownerPool().query<{
      id: string
      template_version: number
      supersedes_template_id: string | null
      implementation_key: string
      parameter_schema: { properties: Record<string, unknown>; required: string[] }
    }>(
      `SELECT id, template_version, supersedes_template_id, implementation_key, parameter_schema
         FROM rule_template
        WHERE kind = 'pay_model' AND code = 'monthly'
        ORDER BY template_version`,
    )

    expect(rows.map((row) => row.template_version)).toEqual([1, 2])
    expect(rows[0]?.id).toBe(world.v1.id)
    expect(rows[1]?.id).toBe(world.v2.id)
    expect(rows[1]?.supersedes_template_id, 'v2 records what it supersedes').toBe(world.v1.id)
    // Same evaluator, different parameter surface — which is the ordinary shape of a
    // template change and the one most likely to be waved through.
    expect(rows[0]?.implementation_key).toBe('pay_model.monthly')
    expect(rows[1]?.implementation_key).toBe('pay_model.monthly')

    // v1's schema is untouched. If a "new version" were ever implemented as an UPDATE
    // this is the assertion that would catch it, and it is the only one that could:
    // every downstream number would still look plausible.
    expect(Object.keys(rows[0]?.parameter_schema.properties ?? {})).not.toContain(NEW_PARAMETER)
    expect(Object.keys(rows[1]?.parameter_schema.properties ?? {})).toContain(NEW_PARAMETER)
    // Optional, as the gate row says: added to the properties, not to the required list.
    expect(rows[1]?.parameter_schema.required ?? []).not.toContain(NEW_PARAMETER)
  })

  it('leaves the activated set pointing at v1', async () => {
    expect(await templateIdOfRule(world.activeRuleId)).toBe(world.v1.id)
  })

  it('is visible to the template registry as a second version of the same template', async () => {
    // The editor renders its parameter form from this list (spec §4, GET /rule-templates),
    // so both versions have to be reachable — an author choosing v2 for next month's
    // draft is the intended workflow, not an accident.
    const registry = createTemplateRegistry()
    const versions = await registry.byKind('pay_model')
    const monthly = versions.filter((template) => template.code === 'monthly')

    expect(monthly.map((template) => template.templateVersion).toSorted()).toEqual([1, 2])
    expect(monthly.map((template) => template.id).toSorted()).toEqual(
      [world.v1.id, world.v2.id].toSorted(),
    )
  })

  it('does not break guardrail 1 — every kind still has a template whose parameters default', async () => {
    // A second version is the easiest way to leave the registry half-specified: a new
    // parameter with no default means a rule set that resolves to "no value" for it.
    const registry = createTemplateRegistry()
    await expect(registry.assertComplete()).resolves.toBeUndefined()
  })
})

describe('phase-0 gate · the activated snapshot resolves unchanged after v2 exists', () => {
  let world: World

  beforeEach(async () => {
    world = await seedPaidMonthThenRegisterV2()
  })

  it('returns v1 parameters, and none of v2', async () => {
    const resolver = createResolver()
    const resolution = await resolver.resolve('pay_model', subject(), DATE)

    expect(resolution.rule.id).toBe(world.activeRuleId)
    expect(resolution.rule.templateId, 'the snapshot resolves through v1').toBe(world.v1.id)

    // The merged set is the rule's parameters over the TEMPLATE's defaults (§2.2), and
    // the template in question is v1. The golden case's salary and its 8-hour
    // denominator (spec §2.6) come back, and the parameter v2 introduced is absent —
    // not defaulted to '0.0000', absent. A parameter that arrives with a harmless
    // default today is a parameter with a meaningful default a year from now.
    expect(resolution.parameters.salary).toBe('600.0000')
    expect(resolution.parameters.denominator_hours_per_day).toBe(8)
    expect(Object.keys(resolution.parameters).toSorted()).toEqual([
      'denominator_hours_per_day',
      'enabled',
      'salary',
    ])
  })

  it('names template version 1 in the trace', async () => {
    const resolver = createResolver()
    const { step } = await resolver.resolve('pay_model', subject(), DATE)

    // "Why this number" is asked about a payslip months later (§4.5). An answer that
    // names the rule but not the template version it ran cannot be checked against a
    // recomputation, because the recomputation is free to have used a different one.
    expect(step.templateCode).toBe('monthly')
    expect(step.templateVersion, 'the trace pins the version that produced the number').toBe(1)
    expect(step.ruleId).toBe(world.activeRuleId)
  })

  it('still resolves to v1 after a draft has adopted v2', async () => {
    // The property in one sentence: editing next month's draft does not change last
    // month's answer. Seeded as a plain draft rather than through fork() so this test
    // fails on the resolver alone.
    await seedDraftRuleSet({
      id: fixtureId('SETADOPTSV', 2),
      name: 'system v2 draft — adopts the new template version',
      version: 2,
      rules: [
        {
          id: fixtureId('RULEADOPTSV', 2),
          kind: 'pay_model',
          targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: world.v2.id,
          parameters: { enabled: true, salary: '600.0000', [NEW_PARAMETER]: '25.0000' },
        },
      ],
    })

    const resolver = createResolver()
    const resolution = await resolver.resolve('pay_model', subject(), DATE)

    expect(resolution.rule.templateId).toBe(world.v1.id)
    expect(Object.keys(resolution.parameters)).not.toContain(NEW_PARAMETER)
  })
})

describe('phase-0 gate · a draft may adopt v2, an activated set may not', () => {
  let world: World

  beforeEach(async () => {
    world = await seedPaidMonthThenRegisterV2()
  })

  it('fork() copies the rules pointing at the same template version', async () => {
    // Spec §2.5: the fork inherits v1. Adopting v2 has to be a decision somebody makes
    // and a dry run reports, never something a fork does on the author's behalf.
    const service = createRuleSetService()
    const draft = await service.fork(world.activeSetId, 'second-author')

    expect(draft.status).toBe('draft')
    expect(draft.version).toBe(2)

    const forked = await service.get(draft.id)
    const payRule = forked.rules.find((rule) => rule.kind === 'pay_model')!
    expect(payRule.templateId, 'the fork inherits the template version').toBe(world.v1.id)

    const { rows } = await ownerPool().query<{ forked_from_id: string | null }>(
      'SELECT forked_from_id FROM rule_set WHERE id = $1',
      [draft.id],
    )
    expect(rows[0]?.forked_from_id).toBe(world.activeSetId)
  })

  it('accepts a draft rule repointed at v2, and leaves the activated set alone', async () => {
    const service = createRuleSetService()
    const draft = await service.fork(world.activeSetId, 'second-author')
    const forked = await service.get(draft.id)
    const payRule = forked.rules.find((rule) => rule.kind === 'pay_model')!

    const adopted = await service.saveRule(draft.id, {
      id: payRule.id,
      kind: payRule.kind,
      targeting: payRule.targeting,
      priority: payRule.priority,
      scopeLevel: payRule.scopeLevel,
      templateId: world.v2.id,
      parameters: { ...payRule.parameters, [NEW_PARAMETER]: '25.0000' },
    })

    expect(adopted.templateId).toBe(world.v2.id)
    expect(await templateIdOfRule(payRule.id)).toBe(world.v2.id)
    // The whole point of the exercise: the paid month did not move.
    expect(await templateIdOfRule(world.activeRuleId)).toBe(world.v1.id)
  })

  it('refuses to repoint the activated set through the service (INV-15)', async () => {
    const service = createRuleSetService()
    const active = await service.get(world.activeSetId)
    const payRule = active.rules.find((rule) => rule.kind === 'pay_model')!

    const refused = await refusal(() =>
      service.saveRule(world.activeSetId, {
        id: payRule.id,
        kind: payRule.kind,
        targeting: payRule.targeting,
        priority: payRule.priority,
        scopeLevel: payRule.scopeLevel,
        templateId: world.v2.id,
        parameters: payRule.parameters,
      }),
    )

    expect(refused.code).toBe(DOMAIN_ERROR_CODES.RuleSetFrozen)
    expect(await templateIdOfRule(world.activeRuleId)).toBe(world.v1.id)
  })

  it('refuses the same repoint at the database, even as the owner (INV-15)', async () => {
    // inv-15.spec.ts proves the trigger in general. It is asserted again here for this
    // specific edit because repointing a template version is the one change to an
    // activated set that alters nothing visible in the rule editor and everything in
    // the arithmetic — so a future relaxation of the trigger's column list would look
    // harmless right up to the moment a closed month is recomputed.
    const refused = await refusal(() =>
      ownerPool().query('UPDATE rule SET template_id = $2 WHERE id = $1', [
        world.activeRuleId,
        world.v2.id,
      ]),
    )

    expect(refused.code).toBe(RESTRICT_VIOLATION)
    expect(refused.message ?? '').toContain('INV-15')
    expect(await templateIdOfRule(world.activeRuleId)).toBe(world.v1.id)
  })
})

describe('phase-0 gate · v1 cannot be removed while a non-draft set references it', () => {
  let world: World

  beforeEach(async () => {
    world = await seedPaidMonthThenRegisterV2()
    // A draft that has adopted v2, so the two versions differ in exactly one way that
    // matters to the removal gate: v1 is pinned by an activated set, v2 by a draft.
    await seedDraftRuleSet({
      id: fixtureId('SETDRAFTONV', 2),
      name: 'system v2 draft',
      version: 2,
      rules: [
        {
          id: fixtureId('RULEDRAFTONV', 2),
          kind: 'pay_model',
          targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: world.v2.id,
          parameters: { enabled: true, salary: '600.0000' },
        },
      ],
    })
  })

  it('retires an unpinned version from the registry and HTTP catalogue without deleting its row', async () => {
    const registry = createTemplateRegistry()
    await registry.retire(world.unreferencedTemplateId, 'system')

    expect((await registry.byKind('queue_sla')).map((row) => row.id)).not.toContain(world.unreferencedTemplateId)
    const catalogue = await new RuleTemplateController().list({ kind: 'queue_sla' })
    expect(catalogue.rows.map((row) => row.id)).not.toContain(world.unreferencedTemplateId)
    const { rows } = await ownerPool().query<{ retired_at: Date | null }>(
      'SELECT retired_at FROM rule_template WHERE id = $1',
      [world.unreferencedTemplateId],
    )
    expect(rows[0]?.retired_at).toBeInstanceOf(Date)
  })

  it('keeps the non-draft pin refusal and lets an existing draft pin resolve', async () => {
    const registry = createTemplateRegistry()
    await expect(registry.retire(world.v1.id, 'system')).rejects.toThrow(/cannot be retired/)
    await registry.retire(world.v2.id, 'system')
    const draftId = fixtureId('SETDRAFTONV', 2)
    const service = createRuleSetService()
    const pinned = (await service.get(draftId)).rules.find((rule) => rule.templateId === world.v2.id)
    expect(pinned).toBeDefined()
    await expect(service.saveRule(draftId, pinned!)).resolves.toMatchObject({ templateId: world.v2.id })
  })

  it('the removal gate scan names v1 and not v2', async () => {
    // This is the check a migration that drops a template version has to pass. It is
    // the discriminating one: the foreign key below refuses every referenced version,
    // whereas the policy is specifically about versions a non-draft set has pinned.
    expect(await templateVersionsPinnedByNonDraftSets()).toEqual([world.v1.id])
  })

  it('carries ON DELETE RESTRICT on rule.template_id', async () => {
    const { rows } = await ownerPool().query<{ conname: string; confdeltype: string }>(
      `SELECT conname, confdeltype
         FROM pg_constraint
        WHERE contype = 'f'
          AND conrelid = 'rule'::regclass
          AND confrelid = 'rule_template'::regclass`,
    )
    expect(rows, 'rule.template_id should have exactly one foreign key').toHaveLength(1)
    // 'r' = RESTRICT. Not 'a' (NO ACTION, deferrable and therefore skippable inside a
    // transaction that also removes the rules), and emphatically not 'c' (CASCADE),
    // which would delete the snapshot's rules along with the template and leave the
    // closed month resolving to nothing at all.
    expect(rows[0]?.confdeltype).toBe('r')
  })

  it('refuses to delete v1', async () => {
    const refused = await refusal(() =>
      ownerPool().query('DELETE FROM rule_template WHERE id = $1', [world.v1.id]),
    )
    expect(refused.code).toBe(FOREIGN_KEY_VIOLATION)

    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM rule_template WHERE id = $1',
      [world.v1.id],
    )
    expect(rows[0]?.count, 'v1 is still there').toBe('1')
  })

  it('refuses to delete a version even a draft still points at', async () => {
    // v2 is referenced only by a draft and by nothing else — no template supersedes it —
    // so this refusal can only come from rule.template_id, which is what makes it a
    // clean proof that the foreign key is the thing doing the work.
    const refused = await refusal(() =>
      ownerPool().query('DELETE FROM rule_template WHERE id = $1', [world.v2.id]),
    )
    expect(refused.code).toBe(FOREIGN_KEY_VIOLATION)
    // Postgres names it after the referencing table and column: table `rule`, column
    // `template_id`.
    expect(refused.constraint).toBe('rule_template_id_fkey')
  })

  it('allows a template nothing references to go, so the refusals above mean something', async () => {
    // The control. Without it "delete is refused" is equally consistent with deletes
    // being impossible for some unrelated reason, which would prove nothing about the
    // snapshot.
    await ownerPool().query('DELETE FROM rule_template WHERE id = $1', [
      world.unreferencedTemplateId,
    ])
    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM rule_template WHERE id = $1',
      [world.unreferencedTemplateId],
    )
    expect(rows[0]?.count).toBe('0')
  })

  it('gives the running API no way to remove a template version at all', async () => {
    // Templates are seeded, never written at runtime (migration 0006): a template
    // created — or removed — by a request is a free formula wearing a template's
    // clothes. So the service path is closed by privilege, not by a code review.
    const pool = appRolePool()
    try {
      const refused = await refusal(() =>
        pool.query('DELETE FROM rule_template WHERE id = $1', [world.v1.id]),
      )
      expect(refused.code).toBe(INSUFFICIENT_PRIVILEGE)
    } finally {
      await pool.end()
    }
  })
})
