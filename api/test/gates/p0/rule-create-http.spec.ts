import { SCOPE_LEVELS } from '@tajwal/contracts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId, seedDraftRuleSet, seedTemplates, target } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * RE-001 (26 Sep QA run) — `POST /rule-sets/{id}/rules`, exercised over real HTTP
 * with the exact body shape a client sends, not a pre-shaped service-layer object.
 *
 * `rule-validation.spec.ts` calls `createRuleSetService().saveRule()` directly, which
 * is why the wire-format half of RE-001 (the frontend's camelCase `scopeLevel`/
 * `templateId` against a body the controller never read as anything but
 * `scope_level`/`template_id`) went uncaught: every existing save-path test skipped
 * the one layer the bug lived in. `envelope.spec.ts` DOES go over HTTP, but only for
 * its own failure cases, which happen to send `scope_level`/`template_id` already —
 * so it proved the controller's read was right without ever proving a real save
 * (200/201, a row on disk) worked end to end.
 *
 * This file proves the two things `app/src/api/rules.ts`'s `useSaveRule` now has to
 * get right: the request body's case (settled as snake_case — spec §4's endpoint
 * table, `docs/phases/phase-0-foundation/spec.md:311`), and that `id` is what decides
 * insert vs. update — `RuleSetService.saveRule()`'s same-set-ownership check, not a
 * second endpoint.
 */

const SET_DRAFT = fixtureId('SETRECREATE', 1)
const RULE_EXISTING = fixtureId('RULEEXIST', 1)

describe('POST /rule-sets/{id}/rules over HTTP — RE-001', () => {
  let app!: TestApp
  let templateId!: string
  let classificationTemplateId!: string

  beforeEach(async () => {
    const templates = await seedTemplates()
    templateId = templates.get('ph_multiplier')!.id
    // `seedTemplates()` intentionally provides a minimal v1 fixture for most P0
    // cases. This save-path case needs the current weekday array field, so give it a
    // dedicated schema instead of pretending the frozen v1 template declared it.
    classificationTemplateId = fixtureId('TPLCLASSARRAY', 1)
    await ownerPool().query(
      `INSERT INTO rule_template
         (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
       VALUES ($1, 'classification_source', 'array-roundtrip', 'مصدر التصنيف', 1, $2::jsonb, 'NotImplementedTemplate')
       ON CONFLICT (id) DO NOTHING`,
      [
        classificationTemplateId,
        JSON.stringify({
          type: 'object',
          required: ['enabled', 'weekday_as_holiday'],
          properties: {
            enabled: { type: 'boolean', default: true },
            weekday_as_holiday: {
              type: 'array',
              default: [],
              items: { type: 'integer', minimum: 1, maximum: 7 },
            },
          },
          additionalProperties: false,
        }),
      ],
    )
    await seedDraftRuleSet({
      id: SET_DRAFT,
      name: 'RE-001 draft',
      rules: [
        {
          id: RULE_EXISTING,
          kind: 'ph_multiplier',
          targeting: target('site', 'eq', 'SITE-JPMC'),
          scopeLevel: SCOPE_LEVELS.site,
          priority: 10,
          templateId,
          parameters: { enabled: true, multiplier: '1.5000' },
        },
      ],
    })
    app = await createTestApp()
  })

  afterEach(async () => {
    await app?.close()
  })

  async function rowsOnSet(): Promise<Array<{ id: string; priority: number; multiplier: string }>> {
    const { rows } = await ownerPool().query<{ id: string; priority: number; parameters: { multiplier: string } }>(
      'SELECT id, priority, parameters FROM rule WHERE rule_set_id = $1 ORDER BY id',
      [SET_DRAFT],
    )
    return rows.map((r) => ({ id: r.id, priority: r.priority, multiplier: r.parameters.multiplier }))
  }

  it('sends the snake_case body the server reads, and the save succeeds', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/rules`).send({
      kind: 'ph_multiplier',
      targeting: target('site', 'eq', 'SITE-CEM'),
      priority: 5,
      scope_level: SCOPE_LEVELS.site,
      template_id: templateId,
      parameters: { enabled: true, multiplier: '1.2500' },
    })

    // Before RE-001's fix, `scope_level`/`template_id` were the only two keys a
    // client could send that the controller happened to already read correctly —
    // this pins that the READ direction was never the problem, so a regression here
    // is a real one, not a re-discovery of RE-001 from the other side.
    expect(response.status, response.text).toBeLessThan(300)
    const body = response.body as { id: string; ruleSetId: string; scopeLevel: number; templateId: string }
    expect(body.ruleSetId).toBe(SET_DRAFT)
    expect(body.scopeLevel).toBe(SCOPE_LEVELS.site)
    expect(body.templateId).toBe(templateId)
  })

  it('saves and reloads weekday_as_holiday as a JSON number array over the HTTP rule path', async () => {
    const { agent } = await app.asStaff()
    const refusedString = await agent.post(`/api/rule-sets/${SET_DRAFT}/rules`).send({
      kind: 'classification_source',
      targeting: target('site', 'eq', 'SITE-JPMC'),
      priority: 5,
      scope_level: SCOPE_LEVELS.site,
      template_id: classificationTemplateId,
      parameters: { enabled: true, weekday_as_holiday: '[1,5]' },
    })
    expect(refusedString.status).toBe(422)

    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/rules`).send({
      kind: 'classification_source',
      targeting: target('site', 'eq', 'SITE-JPMC'),
      priority: 5,
      scope_level: SCOPE_LEVELS.site,
      template_id: classificationTemplateId,
      parameters: { enabled: true, weekday_as_holiday: [1, 5] },
    })

    expect(response.status, response.text).toBeLessThan(300)
    const savedSet = await agent.get(`/api/rule-sets/${SET_DRAFT}`)
    expect(savedSet.status, savedSet.text).toBe(200)
    const savedRule = (savedSet.body as { rules: Array<{ kind: string; parameters: Record<string, unknown> }> }).rules
      .find((row) => row.kind === 'classification_source')
    expect(savedRule?.parameters.weekday_as_holiday).toEqual([1, 5])
    expect((savedRule?.parameters.weekday_as_holiday as unknown[]).every((day) => typeof day === 'number')).toBe(true)
  })

  it('creates a new row when the body carries no id', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/rules`).send({
      kind: 'ph_multiplier',
      targeting: target('site', 'eq', 'SITE-CEM'),
      priority: 5,
      scope_level: SCOPE_LEVELS.site,
      template_id: templateId,
      parameters: { enabled: true, multiplier: '1.2500' },
    })

    expect(response.status, response.text).toBeLessThan(300)
    const body = response.body as { id: string }
    expect(body.id, 'a new rule must not be handed the existing rule\'s id').not.toBe(RULE_EXISTING)

    const rows = await rowsOnSet()
    expect(rows.map((r) => r.id).sort()).toEqual([RULE_EXISTING, body.id].sort())
  })

  it('updates the existing rule IN PLACE when the body carries its id, rather than duplicating it', async () => {
    const { agent } = await app.asStaff()

    // RE-001's second bug, live: `id: ''` was hard-coded on every call, so the
    // frontend's "edit" of RULE_EXISTING would have inserted a sibling row with a new
    // id here, leaving RULE_EXISTING untouched and doubling the set's rule count.
    const response = await agent.post(`/api/rule-sets/${SET_DRAFT}/rules`).send({
      id: RULE_EXISTING,
      kind: 'ph_multiplier',
      targeting: target('site', 'eq', 'SITE-JPMC'),
      priority: 40,
      scope_level: SCOPE_LEVELS.site,
      template_id: templateId,
      parameters: { enabled: true, multiplier: '1.9000' },
    })

    expect(response.status, response.text).toBeLessThan(300)
    const body = response.body as { id: string; priority: number }
    expect(body.id).toBe(RULE_EXISTING)
    expect(body.priority).toBe(40)

    const rows = await rowsOnSet()
    // Still exactly one row — the same id, moved to the new priority/parameters —
    // never two.
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({ id: RULE_EXISTING, priority: 40, multiplier: '1.9000' })
  })
})
