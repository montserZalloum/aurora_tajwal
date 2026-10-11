import { beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { siteProfileId } from '../../../db/seed/p1/keys.js'
import {
  createCompletenessChecker,
  createSeedCohortSource,
  type CompletenessRow,
} from '../../../src/kernel/rules/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate, gate.md §2 — `api/test/gates/p0/profiles-complete.spec.ts`,
 * "each of the four profiles passes the completeness check with zero errors".
 *
 * Green when P0-T14 lands (`api/db/seed/*`, the site-profile service), on top of
 * P0-T12's completeness check.
 *
 * Guardrail 4 (PRD §4.4) ships Phosphate, Maint, Golden and Shutdown so that a new
 * site is configured by picking the nearest and adjusting (requirements §9.1). That
 * is only a shortcut if the starting point is sound. A shipped profile that does not
 * itself pass the completeness check is a trap: the first site configured from it
 * inherits the gap, the check reports it against that site's cohorts, and the person
 * who has to fix it is a supervisor who did not author the profile and has no idea
 * which parameter was never filled in. Four profiles seeded wrong become four
 * families of misconfigured sites — the Excel chaos again, with a nicer editor.
 *
 * A note for whoever implements the check: a profile's rules target the placeholder
 * `site = '$PROFILE'` (spec §1.4), and no seeded cohort lives at that site. Checking a
 * `site_profile` set against raw population cohorts therefore reports every cohort as
 * a gap for every kind. The check has to evaluate a profile against the placeholder —
 * that is what "the profile passes its own check" means.
 */

/** The period the P0 fixtures and the golden case share (spec §2.6). */
const PERIOD = '2026-05'

/**
 * The four, with the pay model each is built around (spec §3, from requirements §9.1).
 * These are seed-local profile keys used to derive stable profile ids.
 */
const PROFILES = [
  { code: 'PHOSPHATE', pay_model: 'shifts — ÷ المطلوب, premiums ÷ 248' },
  { code: 'MAINT', pay_model: 'daily wage — hours × 18/16' },
  { code: 'GOLDEN', pay_model: 'daily wage — (basic ÷ 12) × (salary ÷ 27)' },
  { code: 'SHUTDOWN', pay_model: 'flat cycle — 12 h' },
]

/**
 * The three parameters the customer has not confirmed, and the decision that records
 * the shipped default. DECISIONS.md is explicit about the rule: build with the
 * default, tag the parameter `unconfirmed` in the seed, never block on a DD. The
 * failure mode this guards against is the opposite of over-configuration — a kind
 * left out of the profile entirely because "we don't know the value yet", which the
 * completeness check would then never mention, because a parameter that is not a
 * kind is invisible to it (PRD §3.2.8).
 *
 * The marker convention this gate fixes: the rule's `notes` names the decision and
 * carries the literal token `unconfirmed`, so gate.md §5's "any `unconfirmed`
 * parameter left in the seed" is one query rather than an archaeology exercise.
 */
const UNCONFIRMED = [
  { decision: 'DD-5', kind: 'income_tax', shipped: 'Jordan 2026 statutory brackets' },
  { decision: 'DD-6', kind: 'eos', shipped: 'service years × last basic wage, one month per year' },
  { decision: 'DD-14', kind: 'allowance_proration', shipped: 'denominator = pattern days' },
]

async function ruleSetIdOf(code: string): Promise<string> {
  const { rows } = await ownerPool().query<{ rule_set_id: string }>(
    'SELECT rule_set_id FROM site_profile WHERE id = $1',
    [siteProfileId(code)],
  )
  const id = rows[0]?.rule_set_id
  expect(id, `site_profile ${code} should be seeded (spec §1.4, guardrail 4)`).toBeDefined()
  return id ?? ''
}

/** A finding a person can act on, rather than a stack of object dumps. */
function describeRow(row: CompletenessRow): string {
  const parameter = row.parameter ? ` parameter=${row.parameter}` : ''
  const kind = row.kind ? ` ${row.kind}` : ''
  return `${row.code}${kind}${parameter} cohort=${JSON.stringify(row.cohort)} rules=[${row.rules.join(', ')}]`
}

/**
 * Guardrail 1's SQL, shared by the four profile cases and the nullable negative control.
 *
 * PD-346: an explicitly present JSON null is FILLED only when the parameter's own schema
 * BOTH declares `default: null` AND admits null (a `null` `type`, a `["…","null"]` type
 * array, or an `anyOf`/`oneOf` branch whose type is null). A missing key is unfilled; a null
 * whose schema does not admit null — or whose default is not null — is unfilled. The
 * null-admission half is the load-bearing one: a property can carry `default: null` while
 * excluding null from its type, and such a null is a hole, not a value.
 */
async function unfilledParameters(ruleSetId: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{
    rule_id: string
    kind: string
    parameter: string
  }>(
    `SELECT r.id AS rule_id, r.kind, p.key AS parameter
       FROM rule r
       JOIN rule_template t ON t.id = r.template_id
 CROSS JOIN LATERAL jsonb_each(t.parameter_schema -> 'properties') AS p(key, value)
      WHERE r.rule_set_id = $1
        AND r.archived_at IS NULL
        AND (NOT jsonb_exists(r.parameters, p.key)
             OR (r.parameters -> p.key = 'null'::jsonb
                 AND NOT (jsonb_exists(p.value, 'default')
                          AND p.value -> 'default' = 'null'::jsonb
                          AND (COALESCE(p.value ->> 'type' = 'null', false)
                               OR COALESCE(p.value -> 'type' @> '["null"]'::jsonb, false)
                               OR COALESCE(p.value -> 'anyOf' @> '[{"type":"null"}]'::jsonb, false)
                               OR COALESCE(p.value -> 'oneOf' @> '[{"type":"null"}]'::jsonb, false)))))
      ORDER BY r.kind, p.key`,
    [ruleSetId],
  )
  return rows.map((row) => `${row.kind}.${row.parameter} (rule ${row.rule_id})`)
}

describe('phase-0 gate · the four shipped site profiles', () => {
  beforeEach(async () => {
    // Phase 0 only (P3-FIX-03): `seedAll()` now loads a full generated attendance month, and
    // this file reads no phase-1, -2 or -3 table. `seedThrough` runs the same seed in the same order and
    // stops after the phase this gate is responsible for.
    await seedThrough('p0')
  })

  it.each(PROFILES)(
    '$code passes the completeness check with zero errors',
    async (profile) => {
      const checker = createCompletenessChecker({ cohorts: createSeedCohortSource() })
      const report = await checker.check(await ruleSetIdOf(profile.code), PERIOD, 'gate')

      const errors = report.rows.filter((row) => row.severity === 'error')
      const warnings = report.rows.filter((row) => row.severity === 'warning')
      const warningList = warnings.length ? warnings.map(describeRow).join(' · ') : 'none'

      // A check that enumerated nothing passes trivially, which is exactly how a
      // completeness check quietly stops being one (third meeting §5.3).
      expect(
        report.cohortCount,
        'a check over zero cohorts proves nothing',
      ).toBeGreaterThan(0)

      // Warnings are allowed — the flat-OT case in PRD §3.3 is a warning by design —
      // so they are listed here rather than asserted away, and a reader of a failing
      // run sees both halves at once.
      expect(
        errors.map(describeRow),
        `${profile.code} (${profile.pay_model}) must ship clean. Warnings, which are allowed: ${warningList}`,
      ).toEqual([])
      expect(report.errorCount).toBe(0)
    },
  )

  it.each(PROFILES)(
    '$code leaves every warning it does ship navigable',
    async (profile) => {
      const checker = createCompletenessChecker({ cohorts: createSeedCohortSource() })
      const report = await checker.check(await ruleSetIdOf(profile.code), PERIOD, 'gate')
      const warnings = report.rows.filter((row) => row.severity === 'warning')

      // A warning the customer inherits with the profile has to take them to the
      // parameter it is about; a finding you cannot navigate to is noise, and noise
      // is what gets acknowledged without being read (third meeting §4.3).
      const unnavigable = warnings.filter((row) => !row.fix_link || !row.message_ar)
      expect(
        unnavigable.map(describeRow),
        `${profile.code} ships ${warnings.length} warning(s): ${
          warnings.length ? warnings.map(describeRow).join(' · ') : 'none'
        }`,
      ).toEqual([])
    },
  )

  it.each(PROFILES)(
    '$code carries a value for every parameter of every template it uses',
    async (profile) => {
      // Guardrail 1: every template parameter has a default and every rule is fully
      // specified. A rule that omits a parameter is not "using the default" in any
      // way a reader can see — it is a value that will be decided later, by whoever
      // reads the code, in a month nobody remembers.
      //
      // NULL is the one value that needs the schema to read, and PD-346 settles it: an
      // explicitly present JSON null is FILLED when, and only when, the parameter's own
      // schema admits null AND declares `default: null` (see `unfilledParameters`). A
      // MISSING key is still unfilled, and a null where the schema does not admit null (or
      // declares a non-null default, or no default) is still reported. PD-346 NARROWLY
      // supersedes PD-121's blanket «a null counts as unfilled» for exactly this case;
      // PD-121 remains the rule everywhere else. Phase 4's
      // `classification_source.standard_day_hours` is the first such parameter (BR-20,
      // spec §2.5): null means «no fallback» and is the correct value for the three
      // profiles that are not the shutdown's flat cycle.
      expect(
        await unfilledParameters(await ruleSetIdOf(profile.code)),
        `${profile.code} has unfilled parameters`,
      ).toEqual([])
    },
  )

  it('still reports a null whose schema declares a null default but does NOT admit null', async () => {
    // PD-346's second half, and the reason the predicate is not just `default: null`. A
    // property can declare `default: null` while its allowed TYPE excludes null. GOLDEN's
    // `standard_day_hours` is a real explicit null; mutate only the property's schema to
    // drop the null branch and prove the same null is now unfilled.
    const ruleSetId = await ruleSetIdOf('GOLDEN')
    expect(
      await unfilledParameters(ruleSetId),
      'the seeded profile is clean before the mutation',
    ).toEqual([])

    await ownerPool().query(
      `UPDATE rule_template
          SET parameter_schema = jsonb_set(
                parameter_schema, '{properties,standard_day_hours}',
                '{"type":"string","default":null}'::jsonb)
        WHERE kind = 'classification_source' AND template_version = 3`,
    )

    const reported = await unfilledParameters(ruleSetId)
    expect(
      reported.some((entry) => entry.startsWith('classification_source.standard_day_hours')),
      `a null default with no null-admitting type must stay unfilled — got [${reported.join(' · ')}]`,
    ).toBe(true)
  })

  it('still reports a missing key even when the schema admits null', async () => {
    // The other negative control: deleting the explicit null from a nullable parameter makes
    // it an omission, which is unfilled regardless of the schema.
    const ruleSetId = await ruleSetIdOf('GOLDEN')
    await ownerPool().query(
      `UPDATE rule
          SET parameters = parameters - 'standard_day_hours'
        WHERE rule_set_id = $1 AND kind = 'classification_source'`,
      [ruleSetId],
    )
    const reported = await unfilledParameters(ruleSetId)
    expect(
      reported.some((entry) => entry.startsWith('classification_source.standard_day_hours')),
      'an omitted parameter must be reported',
    ).toBe(true)
  })

  it.each(UNCONFIRMED)(
    '$decision ships its default in every profile, tagged unconfirmed rather than left out',
    async (open) => {
      const { rows } = await ownerPool().query<{
        id: string
        rule_id: string
        notes: string | null
        parameters: Record<string, unknown>
      }>(
        `SELECT p.id, r.id AS rule_id, r.notes, r.parameters
           FROM site_profile p
           JOIN rule r ON r.rule_set_id = p.rule_set_id
          WHERE r.kind = $1 AND r.archived_at IS NULL
          ORDER BY p.id`,
        [open.kind],
      )

      // Present, in all four. An absent kind is invisible to the completeness check,
      // so "we'll add it when the accountant confirms" means the gap is never
      // reported and surfaces first as a halted payroll run in phase 5.
      expect(
        rows.map((row) => row.id).toSorted(),
        `${open.kind} (${open.decision}) must be present in every profile with the shipped default: ${open.shipped}`,
      ).toEqual(PROFILES.map((profile) => siteProfileId(profile.code)).toSorted())

      for (const row of rows) {
        expect(
          Object.keys(row.parameters),
          `${row.id}/${open.kind} must carry the shipped default, not an empty object`,
        ).not.toEqual([])
        // Tagged, so the value is known to be provisional by everyone who reads it
        // and by gate.md §5, which records the remaining ones in STATUS.md.
        expect(
          row.notes ?? '',
          `${row.id}/${open.kind} must be tagged unconfirmed and cite ${open.decision}`,
        ).toContain('unconfirmed')
        expect(row.notes ?? '').toContain(open.decision)
      }
    },
  )
})
