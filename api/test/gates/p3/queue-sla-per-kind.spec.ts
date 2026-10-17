import {
  QUEUE_KINDS,
  QUEUE_KINDS_BLOCKING_CLOSE,
  TARGETING_ATTRS,
  queueSlaParameters,
  resolveQueueSla,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createRuleSetService } from '../../../src/kernel/rules/index.js'
import { seedRuleTemplates } from '../../../db/seed/templates.js'
import { seedRoles } from '../../../db/seed/access-control.js'
import { seedSiteProfiles } from '../../../db/seed/site-profiles.js'
import { seedSystemRuleSet } from '../../../db/seed/system-rule-set.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2 — «ONE resolved `queue_sla` rule answers every queue kind», PD-122 / PD-542.
 *
 * ## What this file is really guarding
 *
 * P3-T02 shipped `queue_sla` with three flat scalars and a header saying the queue kind is
 * chosen «through the rules engine's own targeting (`review_queue_kind` as a targeting
 * attribute)». No such attribute exists, and the failure that follows is not a crash: one
 * rule resolves per cohort, carries ONE `blocks_close`, and all twenty-nine kinds share it. PRD
 * §4.3 needs eighteen `false` and two `true`. Uniform `false` closes a month over overtime
 * nobody authorised; uniform `true` stops every month on an unpaired punch.
 *
 * So the two halves below are both necessary, and neither implies the other:
 *
 *   1. the kind IS answered per kind, from one rule, through one function; and
 *   2. the targeting attribute is still NOT there — because the moment somebody adds it,
 *      the parameter map becomes the second way to say the same thing, and two ways is how
 *      the rail and the escalation job come to disagree.
 *
 * (2) is asserted against the real save path rather than against the constant list. A
 * constant can be edited by the same commit that edits the test; `saveRule` refusing the
 * rule is the behaviour a person would actually hit.
 */

const BLOCKING = new Set<string>(QUEUE_KINDS_BLOCKING_CLOSE)

/**
 * The RULE LAYER only, not `seedAll()`. `test/setup.ts` truncates every business table before
 * each file, so the seeded rule sets have to be rebuilt here — and the three loaders below are
 * the whole of what this file talks about. `createSeedCohortSource()` enumerates its cohorts
 * from `EMPLOYEES` in memory rather than from the database (`completeness/cohort-source.ts`),
 * so the system set can be built, checked, dry-run and activated with no population loaded.
 * The alternative — `seedAll()`, as `profiles-complete-on-real-population.spec.ts` does — loads
 * 240 persons and a year of rosters to assert something about five JSON blobs.
 *
 * It runs `beforeEach`, not `beforeAll`, because `test/setup.ts` truncates every business table
 * before EACH case — so a `beforeAll` seed is present for the first case in a block and gone
 * for the second, which is a failure that reads like a bug in the code under test.
 */
async function seedRuleLayer(): Promise<void> {
  await seedRoles()
  await seedRuleTemplates()
  await seedSystemRuleSet()
  await seedSiteProfiles()
}

/** The shipped table, as `schema.parse({})` gives it to the seed. */
const DEFAULTS = queueSlaParameters.parse({})

describe('queue_sla · one rule, every kind (PD-122, PD-542)', () => {
  it('the shipped defaults block the close on the six registered kinds', () => {
    const blocking = QUEUE_KINDS.filter((kind) => resolveQueueSla(DEFAULTS, kind).blocks_close)
    expect(blocking).toEqual([...QUEUE_KINDS_BLOCKING_CLOSE])
    // Named individually as well, because `toEqual` against the same constant the code reads
    // would still pass if that constant were emptied. PRD §4.3 names these two.
    expect(resolveQueueSla(DEFAULTS, 'unauthorised_overtime').blocks_close).toBe(true)
    expect(resolveQueueSla(DEFAULTS, 'negative_rest_gap').blocks_close).toBe(true)
    expect(resolveQueueSla(DEFAULTS, 'unpaired_punch').blocks_close).toBe(false)
    expect(resolveQueueSla(DEFAULTS, 'classification_missing')).toMatchObject({
      due_after_hours: 24,
      escalates_to_role: 'payroll_accountant',
      blocks_close: true,
    })
    expect(DEFAULTS.by_kind.classification_missing?.notify_role).toBe('project_manager')
  })

  it('every queue kind resolves — ordinary kinds use the scalar fallback', () => {
    for (const kind of QUEUE_KINDS) {
      const resolved = resolveQueueSla(DEFAULTS, kind)
      if (kind !== 'classification_missing') {
        expect(resolved.due_after_hours, `${kind} has no due_after_hours`).toBe(48)
        expect(resolved.escalates_to_role, `${kind} has no escalation role`).toBe('department_head')
      }
      expect(resolved.blocks_close).toBe(BLOCKING.has(kind))
    }
    // Ordinary kinds are NOT in the map: «absent» means the scalars rather than «no SLA»
    // (spec §3's «every queue kind has one», made structural).
    expect(Object.keys(DEFAULTS.by_kind)).toHaveLength(QUEUE_KINDS_BLOCKING_CLOSE.length)
  })

  it('an override says only what it changes, and the rest still comes from the scalars', () => {
    const parameters = queueSlaParameters.parse({
      due_after_hours: 24,
      escalates_to_role: 'site_manager',
      by_kind: { unpaired_punch: { due_after_hours: 4 } },
    })
    expect(resolveQueueSla(parameters, 'unpaired_punch')).toEqual({
      due_after_hours: 4,
      escalates_to_role: 'site_manager',
      blocks_close: false,
    })
    expect(resolveQueueSla(parameters, 'roster_mismatch').due_after_hours).toBe(24)
  })

  it('an entry of `{}` is legal and means «this kind is ordinary»', () => {
    // Worth being able to write down: a profile that has considered a kind and decided it
    // needs nothing special is not the same document as one that never mentioned it.
    const parameters = queueSlaParameters.parse({ by_kind: { sync_conflict: {} } })
    expect(resolveQueueSla(parameters, 'sync_conflict')).toEqual({
      due_after_hours: 48,
      escalates_to_role: 'department_head',
      blocks_close: false,
    })
  })

  it('a kind outside the twenty is refused by the schema, not silently ignored', () => {
    expect(() =>
      queueSlaParameters.parse({ by_kind: { not_a_queue_kind: { blocks_close: true } } }),
    ).toThrow()
  })
})

describe('queue_sla · the kind is NOT a targeting dimension', () => {
  it('`review_queue_kind` is not a targeting attribute', () => {
    // The set is closed by design (`targeting.ts`'s header). This is the cheap half.
    expect(TARGETING_ATTRS).not.toContain('review_queue_kind' as never)
  })

  beforeEach(seedRuleLayer)

  it('saving a rule whose targeting names one is REFUSED by the real save path', async () => {
    // The expensive half, and the one that matters: a constant can be edited by the same
    // commit that edits this test. `saveRule` raising is what a person actually hits.
    const service = createRuleSetService()
    const { rows } = await ownerPool().query<{ id: string; template_id: string }>(
      `SELECT rs.id, t.id AS template_id
         FROM rule_set rs
         JOIN rule_template t ON t.kind = 'queue_sla'
        WHERE rs.kind = 'site_profile' AND rs.status = 'draft'
        LIMIT 1`,
    )
    const target = rows[0]
    expect(target, 'no draft site profile to author against — is the seed loaded?').toBeDefined()
    if (!target) return

    await expect(
      service.saveRule(target.id, {
        id: '',
        kind: 'queue_sla',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the point of the case
        targeting: { all: [{ attr: 'review_queue_kind' as any, op: 'eq', value: 'unpaired_punch' }] },
        priority: 0,
        scopeLevel: 0,
        templateId: target.template_id,
        parameters: DEFAULTS as unknown as Record<string, unknown>,
      }),
    ).rejects.toThrow()
  })
})

describe('queue_sla · what the seed actually wrote', () => {
  let seeded: Array<{ rule_set: string; parameters: Record<string, unknown> }> = []

  beforeEach(async () => {
    await seedRuleLayer()
    const { rows } = await ownerPool().query<{ rule_set: string; parameters: Record<string, unknown> }>(
      `SELECT rs.name AS rule_set, r.parameters
         FROM rule r
         JOIN rule_set rs ON rs.id = r.rule_set_id
        WHERE r.kind = 'queue_sla' AND r.archived_at IS NULL
        ORDER BY rs.name`,
    )
    seeded = rows
  })

  it('the system set and the four profiles each carry a queue_sla rule with a by_kind map', () => {
    // Five, and the count is asserted because a seed that wrote none would make every
    // assertion below vacuous — the shape this repository keeps finding.
    expect(seeded.length, 'no seeded queue_sla rules — is the seed loaded?').toBeGreaterThanOrEqual(5)
    for (const rule of seeded) {
      const parsed = queueSlaParameters.parse(rule.parameters)
      const blocking = QUEUE_KINDS.filter((kind) => resolveQueueSla(parsed, kind).blocks_close)
      expect(blocking, `${rule.rule_set} blocks the close on the wrong kinds`).toEqual([
        ...QUEUE_KINDS_BLOCKING_CLOSE,
      ])
    }
  })

  it('the template row the completeness check reads carries `by_kind` as a parameter', async () => {
    // `profiles-complete.spec.ts` walks `jsonb_each(parameter_schema -> 'properties')` and
    // requires the rule to carry a non-null value for every key. A `by_kind` that never made
    // it into the generated JSON Schema would make the map invisible to that check — which is
    // exactly how a parameter comes to be «configurable, present and dead».
    const { rows } = await ownerPool().query<{ keys: string[] }>(
      `SELECT array_agg(p.key ORDER BY p.key) AS keys
         FROM rule_template t
   CROSS JOIN LATERAL jsonb_each(t.parameter_schema -> 'properties') AS p(key, value)
        WHERE t.kind = 'queue_sla'
          -- PD-542 / PD-661 / G-93: queue_sla v4 added cross-contract blocking and v5
          -- added sick-leave attendance blocking. Read the CURRENT version's row, never the union.
          AND t.template_version = (SELECT max(template_version) FROM rule_template WHERE kind = 'queue_sla')`,
    )
    expect(rows[0]?.keys).toEqual([
      'blocks_close',
      'by_kind',
      'due_after_hours',
      'enabled',
      'escalates_to_role',
    ])
  })
})
