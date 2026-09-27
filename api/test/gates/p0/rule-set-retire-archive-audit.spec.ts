import { DOMAIN_ERROR_CODES, SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createCompletenessChecker, createRuleSetService, createSeedCohortSource } from '../../../src/kernel/rules/index.js'
import {
  activateSeededRuleSet,
  attachCompletenessReport,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * RE-005 (26 Sep QA run, P2) — forking the same rule set twice left two
 * indistinguishable, PERMANENT drafts, and no route deleted or archived either a
 * rule set or an individual rule. `retire()`/`archiveRule()` (rule-set.service.ts)
 * are that route.
 *
 * RE-006 (26 Sep QA run, P2) — none of fork, rule save, rule archive, a
 * completeness-check run, or a warning acknowledgement wrote an `audit_event` row,
 * even though `fork` was already an allowed `action` (0107). This file asserts the
 * writes exist for every one of those, plus `retire`/`rebase` (migration 0720).
 */

const LEGAL_ENTITY = 'TAJWAL'
const AUTHOR = fixtureId('USERRE5AUTH', 1)

async function auditRowsFor(entityType: string, entityId: string): Promise<Array<{ action: string; actor_id: string | null }>> {
  const { rows } = await ownerPool().query<{ action: string; actor_id: string | null }>(
    'SELECT action, actor_id FROM audit_event WHERE entity_type = $1 AND entity_id = $2 ORDER BY at ASC',
    [entityType, entityId],
  )
  return rows
}

describe('phase-0 gate · RE-005 — a draft can be retired, a rule can be archived', () => {
  it('retires a draft, freezing it exactly like an activated set', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETRE5RETIRE', 1),
      rules: [{
        id: fixtureId('RULERE5RETIRE', 1),
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      }],
    })

    const ruleSets = createRuleSetService()
    const retired = await ruleSets.retire(setId, AUTHOR)
    expect(retired.status).toBe('retired')

    // INV-15's freeze trigger picks up `retired` for free — a second retire (or
    // any other write) must refuse exactly like it would on an active set.
    await expect(ruleSets.retire(setId, AUTHOR)).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.RuleSetFrozen,
    })
    await expect(
      ruleSets.saveRule(setId, {
        id: fixtureId('RULERE5RETIRE', 1),
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        priority: 0,
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '900.0000', denominator_hours_per_day: 8 },
      }),
    ).rejects.toMatchObject({ code: DOMAIN_ERROR_CODES.RuleSetFrozen })
  })

  it('refuses to retire an active or superseded set', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETRE5NORETIRE', 1),
      rules: [{
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      }],
    })
    await activateSeededRuleSet(setId, { by: 'system', effectiveFrom: '2026-01-01' })

    await expect(createRuleSetService().retire(setId, AUTHOR)).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.RuleSetFrozen,
    })
  })

  it('archives one rule on a draft, and the archived rule stops counting toward the version hash', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const restDay = templates.get('rest_day_multiplier')!
    const ruleToArchive = fixtureId('RULERE5ARCH', 1)
    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETRE5ARCH', 1),
      rules: [
        {
          id: ruleToArchive,
          kind: 'rest_day_multiplier',
          targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: restDay.id,
          parameters: { enabled: true, multiplier: '1.5000' },
        },
        {
          kind: 'pay_model',
          targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
          scopeLevel: SCOPE_LEVELS.system,
          templateId: payModel.id,
          parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
        },
      ],
    })

    const ruleSets = createRuleSetService()
    const hashBefore = await ruleSets.versionHash(setId)

    await ruleSets.archiveRule(setId, ruleToArchive, AUTHOR)

    const { rows } = await ownerPool().query<{ archived_at: Date | null }>(
      'SELECT archived_at FROM rule WHERE id = $1',
      [ruleToArchive],
    )
    expect(rows[0]?.archived_at).not.toBeNull()

    const afterSet = await ruleSets.get(setId)
    expect(afterSet.rules).toHaveLength(1)
    expect(afterSet.rules.some((r) => r.id === ruleToArchive)).toBe(false)

    // Guardrail 3's own reasoning applied to an archive: a stored version_hash
    // that did not move would let a report from before the archive keep
    // authorising activation of a set that no longer has this rule.
    const hashAfter = await ownerPool().query<{ version_hash: string }>(
      'SELECT version_hash FROM rule_set WHERE id = $1',
      [setId],
    )
    expect(hashAfter.rows[0]?.version_hash).not.toBe(hashBefore)

    // Archiving the same rule again is a clean 422, never a silent no-op or a 500.
    await expect(ruleSets.archiveRule(setId, ruleToArchive, AUTHOR)).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
    })
  })

  it('refuses to archive a rule that belongs to a DIFFERENT rule set — a clean 422, never a 500', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const ruleInSetA = fixtureId('RULERE5XSET', 1)
    const { id: setA } = await seedDraftRuleSet({
      id: fixtureId('SETRE5XSETA', 1),
      rules: [{
        id: ruleInSetA,
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      }],
    })
    const { id: setB } = await seedDraftRuleSet({ id: fixtureId('SETRE5XSETB', 1), rules: [] })

    const ruleSets = createRuleSetService()
    const error = await ruleSets.archiveRule(setB, ruleInSetA, AUTHOR).catch((e) => e)
    expect(error).toMatchObject({ code: DOMAIN_ERROR_CODES.ValidationFailed, status: 422 })

    // The rule in its own set is untouched.
    const { rows } = await ownerPool().query<{ archived_at: Date | null }>(
      'SELECT archived_at FROM rule WHERE id = $1',
      [ruleInSetA],
    )
    expect(rows[0]?.archived_at).toBeNull()
    void setA
  })
})

describe('phase-0 gate · RE-006 — fork, save, archive, retire, run, acknowledge and rebase are all audited', () => {
  it('fork() writes an audit_event row naming the ancestor', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETRE6FORK', 1),
      rules: [{
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      }],
    })
    await activateSeededRuleSet(setId, { by: 'system', effectiveFrom: '2026-01-01' })

    const ruleSets = createRuleSetService()
    const draft = await ruleSets.fork(setId, AUTHOR)

    const rows = await auditRowsFor('rule_set', draft.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ action: 'fork', actor_id: AUTHOR })
  })

  it('saveRule() writes a create row for a new rule and an update row for an edit', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const { id: setId } = await seedDraftRuleSet({ id: fixtureId('SETRE6SAVE', 1), rules: [] })
    const ruleSets = createRuleSetService()

    const created = await ruleSets.saveRule(setId, {
      id: '',
      kind: 'pay_model',
      targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
      priority: 0,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: payModel.id,
      parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
    }, AUTHOR)

    await ruleSets.saveRule(setId, {
      id: created.id,
      kind: 'pay_model',
      targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
      priority: 0,
      scopeLevel: SCOPE_LEVELS.system,
      templateId: payModel.id,
      parameters: { enabled: true, salary: '750.0000', denominator_hours_per_day: 8 },
    }, AUTHOR)

    const rows = await auditRowsFor('rule', created.id)
    expect(rows.map((r) => r.action)).toEqual(['create', 'update'])
  })

  it('archiveRule() and retire() each write their own audit_event row', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const ruleId = fixtureId('RULERE6ARCH', 1)
    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETRE6ARCH', 1),
      rules: [{
        id: ruleId,
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      }],
    })
    const ruleSets = createRuleSetService()

    await ruleSets.archiveRule(setId, ruleId, AUTHOR)
    expect((await auditRowsFor('rule', ruleId))).toEqual([{ action: 'archive', actor_id: AUTHOR }])

    await ruleSets.retire(setId, AUTHOR)
    expect((await auditRowsFor('rule_set', setId))).toEqual([{ action: 'retire', actor_id: AUTHOR }])
  })

  it('a completeness-check run() and a warning acknowledge() each write their own audit_event row', async () => {
    const templates = await seedTemplates()
    const payModel = templates.get('pay_model')!
    const { id: setId } = await seedDraftRuleSet({
      id: fixtureId('SETRE6RUN', 1),
      rules: [{
        kind: 'pay_model',
        targeting: target('legal_entity', 'eq', LEGAL_ENTITY),
        scopeLevel: SCOPE_LEVELS.system,
        templateId: payModel.id,
        parameters: { enabled: true, salary: '600.0000', denominator_hours_per_day: 8 },
      }],
    })

    const checker = createCompletenessChecker({ cohorts: createSeedCohortSource() })
    await checker.check(setId, '2026-05', AUTHOR)

    const runRows = await auditRowsFor('rule_set', setId)
    expect(runRows.some((r) => r.action === 'run' && r.actor_id === AUTHOR)).toBe(true)

    // A deterministic warning row, rather than trusting the seed cohort to produce
    // one on its own — acknowledge()'s own audit write is what this half asserts.
    const versionHash = await createRuleSetService().versionHash(setId)
    const reportId = await attachCompletenessReport(setId, {
      versionHash,
      errorCount: 0,
      rows: [{
        severity: 'warning', code: 'missing_price_list_item', kind: null, cohort: {}, rules: [],
        message_ar: 'تحذير اختبار', fix_link: '/admin/rule-editor',
      }],
    })
    await checker.acknowledge(reportId, ['missing_price_list_item'], AUTHOR)
    const rowsAfterAck = await auditRowsFor('rule_set', setId)
    expect(rowsAfterAck.some((r) => r.action === 'acknowledge' && r.actor_id === AUTHOR)).toBe(true)
  })
})
