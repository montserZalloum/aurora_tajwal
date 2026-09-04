import { describe, expect, it } from 'vitest'
import { ownerPool } from '../setup.js'

/**
 * INV-15 — "an activated rule set is immutable; changes are a new version".
 *
 * Guardrail 2 of requirements §9.4. The reason it is a trigger and not a code
 * convention: recomputing a closed month must produce the same numbers (AD-2), and
 * it cannot if the rules that produced them were edited in place afterwards. An
 * "activated" set that can still be nudged is the most expensive kind of audit
 * failure — everything reconciles until someone asks why last March changed.
 *
 * These specs run as the OWNER, not the app role. That is deliberate: the app role
 * is already blocked by grants, so testing it would prove nothing about the freeze.
 * The trigger has to stop the person with every privilege.
 *
 * The fork half of the invariant (a draft that accepts edits while the active set
 * stays byte-identical) is asserted in gates/p0/template-version-snapshot.spec.ts
 * once fork() exists; here we prove the database refuses the edit at all.
 */

const RESTRICT_VIOLATION = '23001' // restrict_violation, as inv-02-no-write-path.spec.ts:224 has it

async function seedActiveSet(): Promise<{ setId: string; ruleId: string; templateId: string }> {
  const setId = '01RULESETACTIVE00000000001'
  const ruleId = '01RULEACTIVE000000000000A1'
  const templateId = '01TEMPLATEMONTHLY000000001'
  const reportId = '01DRYRUNREPORT00000000001'

  await ownerPool().query(
    `INSERT INTO rule_template (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
     VALUES ($1, 'pay_model', 'monthly', 'راتب شهري', 1, '{"type":"object"}'::jsonb, 'pay_model.monthly')`,
    [templateId],
  )
  // Built as a draft, then activated — the same path the seed and the API take.
  await ownerPool().query(
    `INSERT INTO rule_set (id, name, kind, status, version, version_hash, created_by)
     VALUES ($1, 'system v1', 'system', 'draft', 1, 'hash-v1', 'seed')`,
    [setId],
  )
  await ownerPool().query(
    `INSERT INTO rule (id, rule_set_id, kind, targeting, priority, scope_level, template_id, parameters)
     VALUES ($1, $2, 'pay_model', '{"all":[{"attr":"legal_entity","op":"eq","value":"TAJWAL"}]}'::jsonb,
             0, 0, $3, '{"salary":"600.0000"}'::jsonb)`,
    [ruleId, setId, templateId],
  )
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status)
     VALUES ($1, $2, 'hash-v1', '2026-05', 'seed', 'complete')`,
    [reportId, setId],
  )
  await ownerPool().query(
    `UPDATE rule_set
        SET status = 'active', effective_from = DATE '2026-01-01',
            activated_by = 'seed', activated_at = now(), dry_run_report_id = $2
      WHERE id = $1`,
    [setId, reportId],
  )
  return { setId, ruleId, templateId }
}

describe('INV-15 · an active rule set is frozen', () => {
  it('refuses to edit the set itself', async () => {
    const { setId } = await seedActiveSet()
    await expect(
      ownerPool().query("UPDATE rule_set SET name = 'renamed' WHERE id = $1", [setId]),
    ).rejects.toThrow(/immutable \(INV-15\)/)
    await expect(
      ownerPool().query('UPDATE rule_set SET version = 99 WHERE id = $1', [setId]),
    ).rejects.toThrow(/immutable \(INV-15\)/)
    await expect(
      ownerPool().query("UPDATE rule_set SET version_hash = 'tampered' WHERE id = $1", [setId]),
    ).rejects.toThrow(/immutable \(INV-15\)/)
  })

  it('refuses to edit, add or remove its rules', async () => {
    const { setId, ruleId, templateId } = await seedActiveSet()

    await expect(
      ownerPool().query('UPDATE rule SET priority = 10 WHERE id = $1', [ruleId]),
    ).rejects.toThrow(/immutable \(INV-15\)/)

    await expect(
      ownerPool().query(
        `UPDATE rule SET parameters = '{"salary":"9999.0000"}'::jsonb WHERE id = $1`,
        [ruleId],
      ),
    ).rejects.toThrow(/immutable \(INV-15\)/)

    await expect(
      ownerPool().query(
        `INSERT INTO rule (id, rule_set_id, kind, targeting, priority, scope_level, template_id)
         VALUES ('01RULESNUCKIN00000000001', $1, 'rounding', '{"all":[]}'::jsonb, 5, 3, $2)`,
        [setId, templateId],
      ),
    ).rejects.toThrow(/immutable \(INV-15\)/)

    await expect(
      ownerPool().query('DELETE FROM rule WHERE id = $1', [ruleId]),
    ).rejects.toThrow(/immutable \(INV-15\)/)
  })

  it('leaves the rule byte-identical after every refused attempt', async () => {
    const { ruleId } = await seedActiveSet()
    const before = await ownerPool().query('SELECT * FROM rule WHERE id = $1', [ruleId])

    await ownerPool()
      .query('UPDATE rule SET priority = 10 WHERE id = $1', [ruleId])
      .catch(() => undefined)

    const after = await ownerPool().query('SELECT * FROM rule WHERE id = $1', [ruleId])
    expect(after.rows[0]).toEqual(before.rows[0])
  })

  it('still allows the lifecycle columns activate() moves', async () => {
    const { setId } = await seedActiveSet()
    // Superseding an active set is how a new version takes over; the freeze must not
    // block it, or no second version could ever be activated.
    await expect(
      ownerPool().query("UPDATE rule_set SET status = 'superseded' WHERE id = $1", [setId]),
    ).resolves.toBeDefined()
  })

  it('lets a draft be edited freely — the freeze is about activation, not about rules', async () => {
    const templateId = '01TEMPLATEDRAFT00000000001'
    const draftId = '01RULESETDRAFT000000000001'
    await ownerPool().query(
      `INSERT INTO rule_template (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
       VALUES ($1, 'rounding', 'nearest_quarter', 'تقريب', 1, '{"type":"object"}'::jsonb, 'rounding.nearest_quarter')`,
      [templateId],
    )
    await ownerPool().query(
      `INSERT INTO rule_set (id, name, kind, status, version, created_by)
       VALUES ($1, 'system v2 draft', 'system', 'draft', 2, 'author')`,
      [draftId],
    )
    await ownerPool().query(
      `INSERT INTO rule (id, rule_set_id, kind, targeting, priority, scope_level, template_id)
       VALUES ('01RULEDRAFT0000000000001', $1, 'rounding', '{"all":[]}'::jsonb, 0, 0, $2)`,
      [draftId, templateId],
    )
    await expect(
      ownerPool().query("UPDATE rule SET priority = 7 WHERE id = '01RULEDRAFT0000000000001'"),
    ).resolves.toBeDefined()
    await expect(
      ownerPool().query("UPDATE rule_set SET name = 'renamed draft' WHERE id = $1", [draftId]),
    ).resolves.toBeDefined()
  })
})

describe('INV-15 · activation cannot be faked', () => {
  it('refuses to activate a set with no dry-run report (guardrail 3)', async () => {
    const setId = '01RULESETNODRYRUN000000001'
    await ownerPool().query(
      `INSERT INTO rule_set (id, name, kind, status, version, created_by)
       VALUES ($1, 'no dry run', 'system', 'draft', 1, 'author')`,
      [setId],
    )
    await expect(
      ownerPool().query(
        `UPDATE rule_set SET status = 'active', effective_from = DATE '2026-01-01',
                activated_by = 'someone', activated_at = now()
          WHERE id = $1`,
        [setId],
      ),
    ).rejects.toThrow(/rule_set_activation_needs_dry_run/)
  })

  it('refuses an active set with no activator recorded', async () => {
    const setId = '01RULESETNOACTOR000000001'
    const reportId = '01DRYRUNREPORT00000000002'
    await ownerPool().query(
      `INSERT INTO rule_set (id, name, kind, status, version, created_by)
       VALUES ($1, 'no actor', 'system', 'draft', 1, 'author')`,
      [setId],
    )
    await ownerPool().query(
      `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status)
       VALUES ($1, $2, 'h', '2026-05', 'author', 'complete')`,
      [reportId, setId],
    )
    await expect(
      ownerPool().query(
        `UPDATE rule_set SET status = 'active', effective_from = DATE '2026-01-01',
                dry_run_report_id = $2
          WHERE id = $1`,
        [setId, reportId],
      ),
    ).rejects.toThrow(/rule_set_activated_is_attributed/)
  })

  it('allows only one active system rule set per legal entity', async () => {
    await seedActiveSet()
    const secondId = '01RULESETSECOND0000000001'
    const reportId = '01DRYRUNREPORT00000000003'
    await ownerPool().query(
      `INSERT INTO rule_set (id, name, kind, status, version, created_by)
       VALUES ($1, 'system v2', 'system', 'draft', 2, 'author')`,
      [secondId],
    )
    await ownerPool().query(
      `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status)
       VALUES ($1, $2, 'h2', '2026-05', 'author', 'complete')`,
      [reportId, secondId],
    )
    await expect(
      ownerPool().query(
        `UPDATE rule_set SET status = 'active', effective_from = DATE '2026-02-01',
                activated_by = 'other', activated_at = now(), dry_run_report_id = $2
          WHERE id = $1`,
        [secondId, reportId],
      ),
    ).rejects.toThrow(/rule_set_one_active_system/)
  })
})

// Referenced so a reader can see which error class the trigger raises.
export const _RESTRICT_VIOLATION = RESTRICT_VIOLATION
